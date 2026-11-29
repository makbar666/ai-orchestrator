import { InlineKeyboard, type Context } from "grammy";
import type { Config } from "./config";
import { AutomationState, taskKey } from "./automation-state";
import { GitHubClient } from "./github";
import { GitManagement, type GitAction } from "./git-management";
import { OpenCodeExecution } from "./opencode";
import { redact } from "./secrets";
import type { Task } from "./scheduler";

export const gitCommands = ["git", "diff", "commit", "push", "pr", "close"];

function buttons(allowed: (key: string) => boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const [key, label, data] of [
    ["git_diff", "Lihat Perubahan", "git:diff"], ["git_commit", "Commit", "git:commit"],
    ["git_push", "Push ke GitHub", "git:push"], ["git_commit_push", "Setujui & Push", "git:commit_push"],
    ["git_pr", "Buat Pull Request", "git:pr"], ["git_save", "Simpan untuk Nanti", "git:save"],
    ["git_revision", "Minta Revisi", "git:revision"], ["git_close", "Tutup Issue", "git:close"],
    ["git_resume", "Lanjutkan Scheduler", "git:resume"],
  ]) if (allowed(key)) {
    if (keyboard.inline_keyboard.length) keyboard.row();
    keyboard.text(label, data);
  }
  return keyboard;
}

export class TelegramGit {
  private confirmation?: { action: GitAction; key: string; fingerprint: string; nonce: string; expires: number };
  private viewedDiff?: { key: string; fingerprint: string };
  private revisionInput?: { key: string; expires: number };
  private revisionConfirmation?: { key: string; fingerprint: string; instructions: string; nonce: string; expires: number };

  constructor(
    private state: AutomationState, private manager: GitManagement, private execution: OpenCodeExecution,
    private client: GitHubClient, private github: Config,
    private send: (ctx: Context, message: string) => Promise<void>,
    private notify: (message: string, signal?: AbortSignal, kind?: string) => Promise<boolean | void>,
    private sendButtons: (message: string, keyboard: InlineKeyboard) => Promise<void>,
    private resume: (ctx: Context) => Promise<void>,
    private buttonEnabled: (ctx: Context | undefined, key: string) => boolean = () => true,
  ) {}

  clearPending(): void { this.confirmation = undefined; this.viewedDiff = undefined; this.revisionInput = undefined; this.revisionConfirmation = undefined; }

  async notifyResult(): Promise<void> {
    const pending = this.state.pending;
    if (!pending) return;
    if (!this.buttonEnabled(undefined, "notification_git_review")) return;
    await this.sendButtons(`TINJAUAN DIPERLUKAN\n\n${pending.repository} #${pending.issue}\nScheduler: Dijeda\nPerubahan lokal disimpan. Pilih aksi Git atau gunakan /git nanti.`, buttons((key) => this.buttonEnabled(undefined, key)));
  }

  async handle(ctx: Context, command: string): Promise<void> {
    try {
      if (command === "git") { await this.menu(ctx); return; }
      if (command === "diff") { await this.diff(ctx); return; }
      const action = command === "commit" || command === "push" || command === "pr" || command === "close" ? command : undefined;
      if (action) { await this.preview(ctx, action); return; }
      await this.send(ctx, "Perintah Git tidak dikenal.");
    } catch (error) { await this.send(ctx, redact(error instanceof Error ? error.message : "Aksi Git gagal.")); }
  }

  async callback(ctx: Context, value: string): Promise<void> {
    try {
      const [kind, nonce] = value.split(":");
      if (kind === "resume") { await this.resume(ctx); return; }
      if (kind === "save") {
        await this.state.saveForLater();
        await this.send(ctx, "Disimpan untuk nanti. Perubahan lokal tetap utuh. Scheduler tetap dijeda; gunakan /git untuk kembali ke tugas ini.");
        return;
      }
      if (kind === "diff") { await this.diff(ctx); return; }
      if (kind === "revision") {
        const pending = this.state.pending;
        if (!pending || pending.status === "running" || this.execution.busy || this.manager.active) throw new Error("Tugas harus menunggu tinjauan sebelum revisi.");
        await this.manager.inspect(pending);
        this.revisionInput = { key: pending.key, expires: Date.now() + 10 * 60_000 };
        await this.send(ctx, "Kirim instruksi revisi di chat pribadi ini dalam 10 menit. AI baru berjalan setelah Anda mengonfirmasi kartu berikutnya.");
        return;
      }
      if (kind === "confirm") {
        const confirmation = this.confirmation;
        if (!confirmation || confirmation.nonce !== nonce || confirmation.expires < Date.now()) throw new Error("Konfirmasi Git kedaluwarsa. Gunakan /git dan konfirmasi lagi.");
        this.confirmation = undefined;
        if (this.execution.busy) throw new Error("Eksekusi AI sedang berlangsung. Aksi Git dijeda.");
        const pending = this.state.pending;
        if (!pending || pending.key !== confirmation.key) throw new Error("Tugas tinjauan berubah. Tidak ada aksi Git yang dijalankan.");
        const result = await this.manager.perform(confirmation.action, pending, confirmation.fingerprint);
        this.viewedDiff = undefined;
        if (confirmation.action === "close") await this.state.markIntegrated(pending.key);
        await this.send(ctx, result);
        await this.menu(ctx);
        return;
      }
      if (kind === "confirm_revision") {
        const confirmation = this.revisionConfirmation;
        if (!confirmation || confirmation.nonce !== nonce || confirmation.expires < Date.now()) throw new Error("Konfirmasi revisi kedaluwarsa. Gunakan Minta Revisi lagi.");
        this.revisionConfirmation = undefined;
        await this.startRevision(ctx, confirmation);
        return;
      }
      if (kind === "cancel") {
        this.confirmation = undefined;
        this.revisionConfirmation = undefined;
        this.revisionInput = undefined;
        await this.send(ctx, "Aksi Git dibatalkan. Perubahan lokal tetap utuh.");
        return;
      }
      const action = ["commit", "push", "commit_push", "pr", "close"].includes(kind) ? kind as GitAction : undefined;
      if (action) { await this.preview(ctx, action); return; }
      await this.menu(ctx);
    } catch (error) { await this.send(ctx, redact(error instanceof Error ? error.message : "Aksi Git gagal; perubahan lokal tetap utuh.")); }
  }

  async revisionText(ctx: Context, text: string): Promise<boolean> {
    const input = this.revisionInput;
    if (!input || text.startsWith("/")) return false;
    this.revisionInput = undefined;
    if (input.expires < Date.now()) { await this.send(ctx, "Waktu input revisi habis. Gunakan /git lalu Minta Revisi lagi."); return true; }
    const instructions = text.trim();
    if (!instructions || instructions.length > 1200) { await this.send(ctx, "Berikan instruksi revisi sepanjang 1 hingga 1200 karakter."); return true; }
    try {
      const pending = this.state.pending;
      if (!pending || pending.key !== input.key || pending.status === "running" || this.execution.busy || this.manager.active) throw new Error("Tugas tinjauan berubah. Minta Revisi lagi.");
      const review = await this.manager.inspect(pending);
      this.revisionConfirmation = { key: pending.key, fingerprint: review.fingerprint, instructions, nonce: crypto.randomUUID().slice(0, 12), expires: Date.now() + 5 * 60_000 };
      const keyboard = new InlineKeyboard();
      if (this.buttonEnabled(ctx, "git_confirm_revision")) keyboard.text("Konfirmasi revisi", `git:confirm_revision:${this.revisionConfirmation.nonce}`);
      if (this.buttonEnabled(ctx, "git_cancel")) keyboard.text("Batal", "git:cancel");
      await ctx.reply(`KONFIRMASI REVISI AI\n\n${pending.repository} #${pending.issue}\nBranch: ${review.branch}\nInstruksi: ${instructions}\n\nPerubahan lokal yang ada akan disimpan. Tidak ada penulisan Git atau Push.`, keyboard.inline_keyboard.length ? { reply_markup: keyboard } : undefined);
    } catch (error) { await this.send(ctx, redact(error instanceof Error ? error.message : "Permintaan revisi gagal.")); }
    return true;
  }

  private async menu(ctx: Context): Promise<void> {
    const pending = this.state.pending;
    if (!pending) { await this.send(ctx, "Tidak ada tugas yang menunggu tinjauan Git."); return; }
    const keyboard = buttons((key) => this.buttonEnabled(ctx, key));
    await ctx.reply(`TINJAUAN GIT\n\nRepository: ${pending.repository}\nIssue: #${pending.issue}\nStatus: ${pending.status === "running" ? "berjalan" : pending.status === "review" ? "menunggu tinjauan" : pending.status}${pending.saved ? " (disimpan untuk nanti)" : ""}\nIntegrasi: ${pending.integrated ? "Terverifikasi" : "Tertunda"}\nWorkspace: ${pending.workspace ?? "Belum disiapkan"}\nScheduler: Dijeda`, keyboard.inline_keyboard.length ? { reply_markup: keyboard } : undefined);
  }

  private async diff(ctx: Context): Promise<void> {
    if (this.execution.busy || this.manager.active) throw new Error("Tunggu eksekusi atau aksi Git yang aktif selesai.");
    const pending = this.state.pending;
    if (!pending) throw new Error("Tidak ada tugas yang menunggu tinjauan Git.");
    const review = await this.manager.inspect(pending);
    if (!review.diff) { await this.send(ctx, "Tidak ada perbedaan dari Branch dasar lokal atau working tree."); return; }
    if (review.diff.length > 30_000) throw new Error("Diff Git melebihi batas pesan aman Telegram. Periksa workspace yang disimpan secara lokal.");
    await this.send(ctx, `DIFF GIT AKTUAL\n\n${review.diff}`);
    this.viewedDiff = { key: pending.key, fingerprint: review.fingerprint };
  }

  private async preview(ctx: Context, action: GitAction): Promise<void> {
    if (this.execution.busy || this.manager.active) throw new Error("Tunggu eksekusi atau aksi Git yang aktif selesai.");
    const pending = this.state.pending;
    if (!pending) throw new Error("Tidak ada tugas yang menunggu tinjauan Git.");
    const review = await this.manager.inspect(pending);
    if (action === "commit_push" && (this.viewedDiff?.key !== pending.key || this.viewedDiff.fingerprint !== review.fingerprint)) throw new Error("Lihat Diff Git terbaru sebelum Setujui & Push.");
    const details: Record<GitAction, string> = {
      commit: `Commit ${review.files.length} berkas yang belum di-Commit secara lokal sebagai “${this.manager.commitMessage(review.issue)}”.`,
      push: `Push hanya ${review.branch} ke GitHub. Branch dasar ${review.base} tidak akan di-Push.`,
      commit_push: review.files.length ? `Commit ${review.files.length} berkas yang belum di-Commit, lalu Push hanya ${review.branch} ke GitHub.` : `Push Commit yang sudah ditinjau hanya dari ${review.branch} ke GitHub.`,
      pr: `Buat Pull Request dari ${review.branch} ke ${review.base}. Tidak ada merge.`,
      close: `Tutup Issue #${pending.issue} hanya jika GitHub membuktikan Commit persis dari Branch ini telah di-merge ke ${review.base}.`,
    };
    this.confirmation = { action: action === "commit_push" && !review.files.length ? "push" : action, key: pending.key, fingerprint: review.fingerprint, nonce: crypto.randomUUID().slice(0, 12), expires: Date.now() + 5 * 60_000 };
    const keyboard = new InlineKeyboard();
    if (this.buttonEnabled(ctx, "git_confirm")) keyboard.text("Konfirmasi aksi", `git:confirm:${this.confirmation.nonce}`);
    if (this.buttonEnabled(ctx, "git_cancel")) keyboard.text("Batal", "git:cancel");
    await ctx.reply(`KONFIRMASI AKSI GIT\n\n${pending.repository} #${pending.issue}\n${details[action]}\n\nHEAD saat ini: ${review.head.slice(0, 12)}\nBerkas berubah: ${review.files.join(", ") || "Tidak ada"}\nGunakan Lihat Perubahan sebelum konfirmasi. Perubahan workspace setelah kartu ini membatalkan konfirmasi.`, keyboard.inline_keyboard.length ? { reply_markup: keyboard } : undefined);
  }

  private async startRevision(ctx: Context, confirmation: { key: string; fingerprint: string; instructions: string }): Promise<void> {
    if (this.execution.busy || this.manager.active) throw new Error("Eksekusi atau aksi Git lain sedang berlangsung.");
    const pending = this.state.pending;
    if (!pending || pending.key !== confirmation.key || pending.status === "running" || !pending.workspace) throw new Error("Tugas tinjauan berubah. Revisi tidak dimulai.");
    const review = await this.manager.inspect(pending);
    if (review.fingerprint !== confirmation.fingerprint) throw new Error("Workspace berubah setelah konfirmasi. Tinjau diff dan minta revisi lagi.");
    const task: Task = { project: review.repository, item: review.issue, blockers: await this.client.blockers(review.repository, review.issue) };
    if (taskKey(task) !== pending.key) throw new Error("Identitas issue GitHub berubah. Revisi tidak dimulai.");
    await this.state.beginRevision(pending.key);
    try {
      const completion = this.execution.start(task, pending.model, this.client, this.github.token, this.github.readyLabel, this.notify, { workspace: pending.workspace, instructions: confirmation.instructions });
      void completion.then(async (result) => {
        await this.state.finish(result.status as "Completed" | "Failed" | "Stopped" | "Timed out", result.result, result.workspace);
        try { await this.notifyResult(); } catch { /* Result remains in private state and /result. */ }
      }).catch(async () => { await this.state.interrupt("Revisi terputus. Periksa workspace dan log sebelum melanjutkan."); });
      await this.send(ctx, "Revisi dikonfirmasi. Perubahan lokal disimpan; gunakan /logs dan /result selama dan setelah eksekusi.");
    } catch (error) {
      await this.state.interrupt("Revisi tidak dapat dimulai. Periksa workspace sebelum melanjutkan.");
      throw error;
    }
  }
}
