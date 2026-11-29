import { spawn } from "node:child_process";
import { lstat, mkdir, readdir, realpath, readFile } from "node:fs/promises";
import { resolve, join, relative, isAbsolute } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { createHash } from "node:crypto";
import type { AIConfig } from "./config";
import type { Repository } from "./github";

export function processEnv(): Record<string, string> {
  return { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8", HOME: "/nonexistent", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
}

export function runProcess(command: string[], options: { cwd?: string; env?: Record<string, string>; signal?: AbortSignal; log?: (chunk: string, stream: "stdout" | "stderr") => void; timeoutMs?: number } = {}): Promise<{ code: number; output: string }> {
  return new Promise((done, reject) => {
    if (options.signal?.aborted) { reject(new Error("Operation stopped.")); return; }
    const child = spawn(command[0], command.slice(1), { cwd: options.cwd, env: options.env ?? processEnv(), detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let output = "";
    const kill = () => {
      try { if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL"); } catch { /* Process may have already exited. */ }
    };
    const timeout = setTimeout(kill, options.timeoutMs ?? 120_000);
    options.signal?.addEventListener("abort", kill, { once: true });
    const decoders = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
    const pending = { stdout: "", stderr: "" };
    const read = (stream: "stdout" | "stderr", data: Buffer) => {
      const chunk = decoders[stream].write(data);
      output = (output + chunk).slice(-2_000_000);
      pending[stream] += chunk;
      let end: number;
      while ((end = pending[stream].indexOf("\n")) >= 0) {
        options.log?.(pending[stream].slice(0, end + 1), stream);
        pending[stream] = pending[stream].slice(end + 1);
      }
    };
    child.stdout.on("data", (data: Buffer) => read("stdout", data));
    child.stderr.on("data", (data: Buffer) => read("stderr", data));
    child.on("error", () => { clearTimeout(timeout); options.signal?.removeEventListener("abort", kill); reject(new Error("Required local executable could not be started.")); });
    child.on("close", (code) => {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", kill);
      for (const stream of ["stdout", "stderr"] as const) {
        const tail = decoders[stream].end();
        output += tail;
        if (pending[stream] || tail) options.log?.(pending[stream] + tail, stream);
      }
      done({ code: code ?? -1, output });
    });
  });
}

async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true; } catch (error: any) { if (error.code === "ENOENT") return false; throw error; }
}

async function git(cwd: string, args: string[], signal?: AbortSignal, token?: string) {
  const env = processEnv();
  if (token) {
    env.GIT_CONFIG_COUNT = "1";
    env.GIT_CONFIG_KEY_0 = "http.https://github.com/.extraheader";
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  }
  const result = await runProcess(["git", "-c", "core.hooksPath=/dev/null", "-c", "credential.helper=", ...args], { cwd, env, signal });
  if (result.code !== 0) throw new Error("Git operation failed. Check repository access, branch state, and workspace permissions. Local changes are retained.");
  return result.output;
}

export async function prepareWorkspace(config: AIConfig, repo: Repository, issueNumber: number, token: string, signal: AbortSignal) {
  const root = resolve(config.workspaceRoot);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const physicalRoot = await realpath(root);
  const source = await realpath(process.cwd());
  if (physicalRoot === source || source.startsWith(physicalRoot + "/")) throw new Error("Workspace root cannot contain the running orchestrator source.");
  const directory = join(physicalRoot, `repo-${repo.id}`);
  if (!await exists(directory)) {
    await git(physicalRoot, ["clone", "--no-recurse-submodules", "--", `https://github.com/${repo.full_name}.git`, directory], signal, token);
  }
  if ((await lstat(directory)).isSymbolicLink() || await realpath(directory) !== directory) throw new Error("Workspace symlinks are not allowed.");
  const gitDir = join(directory, ".git");
  if (!(await lstat(gitDir)).isDirectory() || (await lstat(gitDir)).isSymbolicLink()) throw new Error("Expected an isolated clone with its own .git directory.");
  const top = (await git(directory, ["rev-parse", "--show-toplevel"], signal)).trim();
  if (await realpath(top) !== directory) throw new Error("Workspace repository identity mismatch.");
  const origin = (await git(directory, ["remote", "get-url", "origin"], signal)).trim();
  if (origin.toLowerCase() !== `https://github.com/${repo.full_name}.git`.toLowerCase()) throw new Error("Workspace origin does not match the selected GitHub repository.");
  if ((await git(directory, ["status", "--porcelain", "--untracked-files=all"], signal)).trim()) throw new Error("Workspace has uncommitted changes. Inspect them manually before another execution.");
  await inspectFiles(directory);
  const branch = `ai/issue-${issueNumber}`;
  const reused = (await git(directory, ["branch", "--show-current"], signal)).trim() === branch;
  if (!reused) await git(directory, ["switch", "-c", branch], signal);
  return { directory, branch, reused };
}

async function inspectFiles(directory: string) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (item.name === ".git") continue;
    if (item.isSymbolicLink()) throw new Error("Execution refused: clone contains symlinks.");
    if (/^(\.env(?:\..*)?|credentials(?:\..*)?|id_rsa|id_ed25519)$/i.test(item.name) && !/\.example$/i.test(item.name)
      || /\.(pem|p12|pfx|key)$/i.test(item.name)) throw new Error("Execution refused: potential credential files in clone. Use a clean isolated test repository.");
    if (item.isDirectory()) await inspectFiles(join(directory, item.name));
  }
}

export async function changedFiles(directory: string): Promise<string[]> {
  const output = await git(directory, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const entries = output.split("\0").filter(Boolean);
  return entries.map((entry) => {
    const path = entry.slice(3);
    if (isAbsolute(path) || relative(directory, resolve(directory, path)).startsWith("..")) throw new Error("Unexpected changed file outside workspace.");
    return `${entry.slice(0, 2).trim()} ${path}`;
  });
}

export async function reviewWorkspaceResolved(root: string, directory?: string, previousIssue?: number): Promise<boolean> {
  if (!directory) return true;
  const physicalRoot = await realpath(resolve(root));
  let physicalDirectory: string;
  try { physicalDirectory = await realpath(directory); }
  catch (error: any) { if (error.code === "ENOENT") return true; throw error; }
  if (physicalDirectory !== directory || relative(physicalRoot, physicalDirectory).startsWith("..") || physicalDirectory === physicalRoot) {
    throw new Error("Pending workspace is outside the configured workspace root.");
  }
  if ((await changedFiles(physicalDirectory)).length) return false;
  if (previousIssue !== undefined) {
    const branch = (await git(physicalDirectory, ["branch", "--show-current"])).trim();
    if (branch === `ai/issue-${previousIssue}`) return false;
  }
  return true;
}

export async function verifyRevisionWorkspace(root: string, repo: Repository, issueNumber: number, directory: string): Promise<void> {
  const physicalRoot = await realpath(resolve(root));
  const expected = join(physicalRoot, `repo-${repo.id}`);
  if (directory !== expected || await realpath(directory) !== expected || (await lstat(directory)).isSymbolicLink()) throw new Error("Revision workspace identity mismatch.");
  const top = (await git(directory, ["rev-parse", "--show-toplevel"])).trim();
  const origin = (await git(directory, ["remote", "get-url", "origin"])).trim();
  const branch = (await git(directory, ["branch", "--show-current"])).trim();
  if (top !== expected || origin.toLowerCase() !== `https://github.com/${repo.full_name}.git`.toLowerCase() || branch !== `ai/issue-${issueNumber}`) {
    throw new Error("Revision requires the original cleanly identified AI issue branch and origin.");
  }
  await inspectFiles(directory);
}

export async function workspaceFingerprint(directory: string): Promise<string> {
  const files = await changedFiles(directory);
  const hash = createHash("sha256");
  for (const entry of files) {
    const path = entry.slice(entry.indexOf(" ") + 1);
    const full = resolve(directory, path);
    if (relative(directory, full).startsWith("..")) throw new Error("Changed file escaped the workspace.");
    hash.update(entry).update("\0");
    try {
      const stat = await lstat(full);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 2_000_000) throw new Error("Unsafe or oversized changed file in revision workspace.");
      hash.update(await readFile(full));
    } catch (error: any) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return hash.digest("hex");
}

export async function sandboxCommand(bin: string, directory: string): Promise<string[]> {
  if (process.platform !== "linux" || process.getuid?.() === 0) throw new Error("Execution requires a Linux non-root service user and bubblewrap. Windows and root execution are refused.");
  const runtime = await realpath(bin);
  const magic = await Bun.file(runtime).slice(0, 4).arrayBuffer();
  if (Buffer.from(magic).toString("hex") !== "7f454c46") throw new Error("OPENCODE_BIN must resolve to the standalone Linux ELF OpenCode binary, not a shell/npm wrapper.");
  const args = ["bwrap", "--die-with-parent", "--new-session", "--unshare-all", "--share-net", "--cap-drop", "ALL"];
  const source = await realpath(process.cwd());
  for (const path of ["/usr", "/lib", "/lib64", "/bin"]) {
    if (!await exists(path)) continue;
    const physical = await realpath(path);
    if ([source, directory].some((candidate) => candidate === physical || candidate.startsWith(physical + "/"))) {
      throw new Error("Isolation refused: application/workspaces must be outside mounted system runtime directories (use a dedicated /srv directory).");
    }
    args.push("--ro-bind", path, path);
  }
  args.push("--dir", "/etc", "--dir", "/etc/ssl");
  for (const path of ["/etc/ssl/certs", "/etc/resolv.conf", "/etc/hosts"]) if (await exists(path)) args.push("--ro-bind", await realpath(path), path);
  args.push("--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/home", "--dir", "/home/agent",
    "--dir", "/runtime", "--ro-bind", runtime, "/runtime/opencode", "--bind", directory, "/workspace",
    "--tmpfs", "/workspace/.git", "--remount-ro", "/workspace/.git", "--chdir", "/workspace");
  return args;
}
