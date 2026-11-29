import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { Config } from "./config";
import { GitHubClient, type Issue, type Repository } from "./github";
import type { PendingTask } from "./automation-state";
import { processEnv, runProcess } from "./workspace";

export type GitAction = "commit" | "push" | "commit_push" | "pr" | "close";
export type GitReview = { pending: PendingTask; repository: Repository; issue: Issue; branch: string; base: string; head: string; files: string[]; diff: string; fingerprint: string };

function message(issue: Issue): string {
  const title = issue.title.replace(/[\r\n\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim();
  return `Issue #${issue.number}: ${title}`.slice(0, 72);
}

export class GitManagement {
  private busy = false;
  constructor(private github: Config, private client: GitHubClient, private root: string, private allowed: Set<string>) {}

  get active(): boolean { return this.busy; }

  private async git(cwd: string, args: string[], write = false, allowedExit = [0]): Promise<string> {
    const env = processEnv();
    if (write) {
      const token = process.env.GITHUB_WRITE_TOKEN?.trim();
      if (!token) throw new Error("Atur GITHUB_WRITE_TOKEN untuk aksi penulisan GitHub ini.");
      env.GIT_CONFIG_COUNT = "1";
      env.GIT_CONFIG_KEY_0 = "http.https://github.com/.extraheader";
      env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
    }
    const result = await runProcess(["git", "-c", "core.hooksPath=/dev/null", "-c", "credential.helper=", ...args], { cwd, env, timeoutMs: 120_000 });
    if (!allowedExit.includes(result.code)) throw new Error(`Git ${args[0]} gagal (kode keluar ${result.code}); perubahan lokal disimpan. Periksa workspace dan kredensial.`);
    if (result.output.length >= 1_900_000) throw new Error("Keluaran Git terlalu besar untuk tinjauan aman di Telegram. Periksa workspace secara lokal.");
    return result.output;
  }

  private async api(repo: string, path: string, method = "GET", body?: unknown): Promise<any> {
    const token = method === "GET" ? process.env.GITHUB_WRITE_TOKEN?.trim() || this.github.token : process.env.GITHUB_WRITE_TOKEN?.trim();
    if (!token) throw new Error("Atur GITHUB_WRITE_TOKEN dengan izin tulis Contents, Pull requests, dan Issues sebelum menulis ke GitHub.");
    const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "X-GitHub-Api-Version": "2026-03-10", "User-Agent": "ai-orchestrator-git-management" },
      body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub ${method} ${path.split("?")[0]} menghasilkan HTTP ${response.status}; perubahan lokal disimpan.`);
    if (response.headers.get("link")?.includes('rel="next"')) throw new Error("GitHub mengembalikan terlalu banyak Pull Request untuk diperiksa dengan aman. Periksa secara manual.");
    return response.json();
  }

  async inspect(pending: PendingTask): Promise<GitReview> {
    if (pending.status === "running" || !pending.workspace) throw new Error("Tunggu hasil tugas dan workspace sebelum tinjauan Git.");
    if (!this.allowed.has(pending.repository.toLowerCase())) throw new Error("Repository tidak ada dalam daftar izin pengelolaan Git.");
    const repository = (await this.client.projects()).find((project) => project.full_name.toLowerCase() === pending.repository.toLowerCase());
    if (!repository?.default_branch) throw new Error("Repository atau Branch bawaan tidak tersedia dalam cakupan GitHub yang diizinkan.");
    const root = await realpath(resolve(this.root));
    const workspace = await realpath(pending.workspace);
    if (workspace !== pending.workspace || workspace !== join(root, `repo-${repository.id}`) || relative(root, workspace).startsWith("..")) {
      throw new Error("Identitas workspace tertunda tidak sesuai dengan Repository yang diizinkan.");
    }
    const stat = await lstat(workspace);
    const gitStat = await lstat(join(workspace, ".git"));
    if (!stat.isDirectory() || stat.isSymbolicLink() || !gitStat.isDirectory() || gitStat.isSymbolicLink()) throw new Error("Workspace atau metadata Git bukan direktori tepercaya.");
    const origin = (await this.git(workspace, ["remote", "get-url", "origin"])).trim();
    if (origin.toLowerCase() !== `https://github.com/${repository.full_name}.git`.toLowerCase()) throw new Error("Origin Git workspace tidak sesuai dengan Repository yang diizinkan.");
    const branch = (await this.git(workspace, ["branch", "--show-current"])).trim();
    if (branch !== `ai/issue-${pending.issue}`) throw new Error("Aksi Git memerlukan Branch AI khusus issue.");
    const head = (await this.git(workspace, ["rev-parse", "HEAD"])).trim();
    const status = await this.git(workspace, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
    const files = status.split("\0").filter(Boolean).map((entry) => entry.slice(3));
    if (files.length > 100) throw new Error("Terlalu banyak berkas berubah untuk tinjauan Git di Telegram.");
    const branchDiff = await this.git(workspace, ["diff", "--no-ext-diff", "--binary", `${repository.default_branch}...HEAD`, "--"]);
    const workingDiff = await this.git(workspace, ["diff", "--no-ext-diff", "--binary", "HEAD", "--"]);
    let diff = `${branchDiff ? `Perubahan Branch yang sudah di-Commit:\n${branchDiff}` : ""}${workingDiff ? `\nPerubahan yang belum di-Commit:\n${workingDiff}` : ""}`;
    const untracked = (await this.git(workspace, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
    for (const file of untracked) {
      const path = resolve(workspace, file);
      if (relative(workspace, path).startsWith("..") || (await lstat(path)).isSymbolicLink()) throw new Error("Path berkas berubah atau symlink tidak aman.");
      diff += await this.git(workspace, ["diff", "--no-index", "--binary", "--", "/dev/null", file], false, [0, 1]);
    }
    if (diff.length >= 1_900_000) throw new Error("Diff terlalu besar untuk tinjauan aman di Telegram.");
    const fingerprint = createHash("sha256").update(head).update("\0").update(status).update("\0").update(diff).digest("hex");
    const issue = await this.client.issue(repository, pending.issue);
    if (issue.pull_request) throw new Error("Tugas tertunda tidak lagi mengacu pada issue GitHub.");
    return { pending, repository, issue, branch, base: repository.default_branch, head, files, diff, fingerprint };
  }

  private async remoteHead(review: GitReview): Promise<string | undefined> {
    const path = `git/ref/heads/${review.branch.split("/").map(encodeURIComponent).join("/")}`;
    try { return (await this.api(review.repository.full_name, path)).object?.sha as string | undefined; }
    catch (error) { if (error instanceof Error && error.message.includes("HTTP 404")) return undefined; throw error; }
  }

  private async pulls(review: GitReview): Promise<any[]> {
    const owner = review.repository.full_name.split("/")[0];
    const query = new URLSearchParams({ state: "all", head: `${owner}:${review.branch}`, base: review.base, per_page: "100" });
    const pulls = await this.api(review.repository.full_name, `pulls?${query}`);
    if (!Array.isArray(pulls)) throw new Error("Respons Pull Request GitHub tidak sesuai.");
    return pulls.filter((pr) => pr.head?.ref === review.branch && pr.head?.repo?.full_name?.toLowerCase() === review.repository.full_name.toLowerCase() && pr.base?.ref === review.base);
  }

  async perform(action: GitAction, pending: PendingTask, expectedFingerprint: string): Promise<string> {
    try { await lstat(join(this.root, ".automation", "deployment.lock")); throw new Error("Deployment sedang berlangsung. Aksi Git dijeda."); }
    catch (error: any) { if (error.code !== "ENOENT") throw error; }
    if (this.busy) throw new Error("Aksi Git sedang berlangsung.");
    this.busy = true;
    try {
      const review = await this.inspect(pending);
      if (review.fingerprint !== expectedFingerprint) throw new Error("Workspace berubah setelah konfirmasi. Lihat diff dan konfirmasi lagi.");
      if (action === "commit" || action === "commit_push") {
        if (!review.files.length) throw new Error("Tidak ada perubahan yang belum di-Commit; Commit duplikat ditolak.");
        await this.git(pending.workspace!, ["add", "--all", "--"]);
        await this.git(pending.workspace!, ["-c", "user.name=AI Orchestrator", "-c", "user.email=ai-orchestrator@users.noreply.github.com", "commit", "-m", message(review.issue)]);
        const committed = (await this.git(pending.workspace!, ["rev-parse", "HEAD"])).trim();
        if (action === "commit") return `Commit lokal pada ${review.branch}: ${committed.slice(0, 12)}. Tidak ada Push.`;
        try { return `${await this.push(await this.inspect(pending))}\nCommit lokal: ${committed.slice(0, 12)}`; }
        catch (error) { throw new Error(`Commit lokal ${committed.slice(0, 12)} disimpan. Push gagal: ${error instanceof Error ? error.message : "kesalahan tidak diketahui"}`); }
      }
      if (action === "push") return this.push(review);
      if (action === "pr") {
        if (review.files.length) throw new Error("Commit semua perubahan lokal sebelum membuat Pull Request.");
        if (await this.remoteHead(review) !== review.head) throw new Error("Branch AI belum di-Push pada Commit lokal yang ditinjau. Push dahulu.");
        const existing = await this.pulls(review);
        if (existing.length) return `Pull Request sudah ada: ${existing[0].html_url}`;
        const created = await this.api(review.repository.full_name, "pulls", "POST", { title: message(review.issue), head: review.branch, base: review.base, body: `Implements issue #${review.issue.number}. Review and merge manually.` });
        return `Pull Request dibuat: ${created.html_url}`;
      }
      if (action === "close") {
        if (review.files.length) throw new Error("Workspace lokal masih memiliki perubahan yang belum di-Commit. Tinjau sebelum menutup issue.");
        const merged = (await this.pulls(review)).find((pr) => pr.merged_at && pr.head?.sha === review.head);
        if (!merged) throw new Error("Tidak ada Pull Request yang telah di-merge yang membuktikan Commit Branch AI ini masuk ke Branch dasar. Issue tetap terbuka.");
        if (review.issue.state === "closed") return `Issue #${review.issue.number} sudah ditutup.`;
        await this.api(review.repository.full_name, `issues/${review.issue.number}`, "PATCH", { state: "closed", state_reason: "completed" });
        return `Issue #${review.issue.number} ditutup setelah integrasi Pull Request #${merged.number} yang terverifikasi ke ${review.base}.`;
      }
      throw new Error("Aksi Git tidak dikenal.");
    } finally { this.busy = false; }
  }

  private async push(review: GitReview): Promise<string> {
    if (review.files.length) throw new Error("Commit perubahan lokal sebelum Push. Berkas yang belum di-Commit tidak disertakan dalam Push.");
    if (await this.remoteHead(review) === review.head) return `Branch AI ${review.branch} sudah di-Push pada ${review.head.slice(0, 12)}.`;
    await this.git(review.pending.workspace!, ["push", "origin", `HEAD:refs/heads/${review.branch}`], true);
    if (await this.remoteHead(review) !== review.head) throw new Error("Push selesai tetapi Branch AI jarak jauh tidak sesuai dengan HEAD lokal. Periksa GitHub sebelum mencoba lagi.");
    return `Push ${review.branch} ke GitHub pada ${review.head.slice(0, 12)}. Branch dasar ${review.base} tidak diubah.`;
  }

  commitMessage(issue: Issue): string { return message(issue); }
}
