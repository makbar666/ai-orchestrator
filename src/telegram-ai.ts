import { InlineKeyboard, type Context } from "grammy";
import { loadAIConfig, type Config } from "./config";
import { GitHubClient } from "./github";
import { NineRouterClient } from "./nine-router";
import { OpenCodeExecution, runtimeStatus } from "./opencode";
import { dependencyStatus, readTasks, type Task } from "./scheduler";
import { redact } from "./secrets";

export const aiCommands = ["ai", "models", "model", "execute", "stop", "logs", "result"];

export class TelegramAI {
  private selected = process.env.NINE_ROUTER_DEFAULT_MODEL?.trim() || "";
  readonly execution = new OpenCodeExecution();
  private models?: { nonce: string; ids: string[]; expires: number };
  private tasks?: { nonce: string; items: Task[]; expires: number };
  private confirmation?: { nonce: string; task: Task; model: string; expires: number };

  constructor(private client: GitHubClient, private github: Config, private send: (ctx: Context, message: string) => Promise<void>, private notify: (message: string, signal?: AbortSignal, kind?: string) => Promise<boolean | void>, private manualAllowed: () => boolean = () => true, private manualStart?: (task: Task, model: string) => Promise<void>, private buttonEnabled: (ctx: Context, key: string) => boolean = () => true) {}

  clearPending(): void { this.models = undefined; this.tasks = undefined; this.confirmation = undefined; }

  selectedModel(): string { return this.selected; }
  executeAutomatic(task: Task, model: string) {
    return this.execution.start(task, model, this.client, this.github.token, this.github.readyLabel, this.notify);
  }

  async handle(ctx: Context, action: string, value = ""): Promise<void> {
    try {
      if (action === "stop") {
        await this.send(ctx, this.execution.stop() ? "Menghentikan eksekusi aktif dan grup prosesnya..." : "Tidak ada eksekusi AI aktif.");
        return;
      }
      if (action === "logs" || action === "result") {
        await this.send(ctx, action === "logs" ? this.execution.logs() : this.execution.latest);
        return;
      }
      if (action === "ai") {
        let gateway = "Belum dikonfigurasi";
        let runtime = "Belum diperiksa";
        try {
          const config = loadAIConfig();
          const models = await new NineRouterClient(config).models();
          gateway = models.discovered ? `Terhubung; ${models.ids.length} Model ditemukan` : "Penemuan Model tidak didukung; hanya Model bawaan, API chat belum diverifikasi";
          try { const status = await runtimeStatus(config); runtime = `Terpasang: ${status.version}; sandbox diverifikasi saat eksekusi`; }
          catch (error) { runtime = error instanceof Error ? error.message : "Runtime tidak tersedia"; }
        } catch (error) { gateway = error instanceof Error ? error.message : "Tidak tersedia"; }
        await this.send(ctx, `KONFIGURASI AI\n\n9Router: ${gateway}\nModel terpilih: ${this.selected || "Tidak ada"}\nOpenCode: ${runtime}\nSandbox: ${process.env.AI_SANDBOX?.trim() || "bubblewrap"}\nEksekusi: ${this.execution.busy ? "Aktif" : "Siaga"}\nReviewer: Belum dikonfigurasi\nScheduler: Lihat /status\nTidak ada penyedia atau Model cadangan. Tidak ada penulisan Git otomatis.`);
        return;
      }
      if (action === "models" || action === "model") {
        const response = await new NineRouterClient(loadAIConfig()).models();
        if (action === "model" && value.trim()) {
          if (this.execution.busy) throw new Error("Model tidak dapat diubah selama eksekusi aktif.");
          if (!response.ids.includes(value.trim())) throw new Error("ID Model tidak tersedia. Gunakan /models atau atur Model bawaan jika penemuan tidak didukung.");
          this.selected = value.trim();
          this.confirmation = undefined;
          await this.send(ctx, `Model 9Router terpilih: ${this.selected}\nPemanggilan alat dan penyuntingan diverifikasi saat eksekusi yang dikonfirmasi.`);
          return;
        }
        this.models = { nonce: crypto.randomUUID().slice(0, 8), ids: response.ids, expires: Date.now() + 15 * 60_000 };
        await this.modelPage(ctx, 0);
        return;
      }
      if (action === "execute") {
        if (!this.manualAllowed()) throw new Error("Jeda mode otomatis sebelum memulai eksekusi manual.");
        if (this.execution.busy) throw new Error("Eksekusi sedang berlangsung. Gunakan /stop atau /result.");
        if (!this.selected) throw new Error("Pilih Model 9Router dahulu melalui /models atau /model <exact-id>.");
        loadAIConfig();
        const projects = await this.client.projects();
        const { ready } = await readTasks(this.client, projects, this.github.readyLabel);
        this.tasks = { nonce: crypto.randomUUID().slice(0, 8), items: ready, expires: Date.now() + 15 * 60_000 };
        this.confirmation = undefined;
        await this.taskPage(ctx, 0);
        return;
      }
      const [kind, nonce, rawIndex] = value.split(":");
      const index = Number(rawIndex);
      if (action !== "callback") throw new Error("Aksi AI tidak dikenal.");
      if (kind === "confirm" || kind === "cancel") {
        const confirmed = this.confirmation;
        if (!confirmed || nonce !== confirmed.nonce || confirmed.expires < Date.now()) throw new Error("Konfirmasi kedaluwarsa. Gunakan /execute lagi.");
        this.confirmation = undefined;
        if (kind === "cancel") { await this.send(ctx, "Eksekusi dibatalkan."); return; }
        if (!this.manualAllowed()) throw new Error("Jeda mode otomatis sebelum memulai eksekusi manual.");
        if (this.manualStart) await this.manualStart(confirmed.task, confirmed.model);
        else this.execution.start(confirmed.task, confirmed.model, this.client, this.github.token, this.github.readyLabel, this.notify);
        await this.send(ctx, "Konfirmasi diterima. Kelayakan GitHub, isolasi runtime, dan Model terpilih diperiksa ulang. Gunakan /stop untuk membatalkan.");
        return;
      }
      if (!Number.isSafeInteger(index) || index < 0) throw new Error("Pilihan tidak valid.");
      if (kind === "models" || kind === "select") {
        if (!this.models || nonce !== this.models.nonce || this.models.expires < Date.now()) throw new Error("Menu Model kedaluwarsa. Gunakan /models.");
        if (kind === "models") { await this.modelPage(ctx, index); return; }
        if (this.execution.busy) throw new Error("Model tidak dapat diubah selama eksekusi.");
        const model = this.models.ids[index];
        if (!model) throw new Error("Pilihan Model tidak valid.");
        this.selected = model;
        this.confirmation = undefined;
        await this.send(ctx, `Model 9Router terpilih: ${model}\nGunakan /execute untuk memilih issue Ready.`);
        return;
      }
      if (kind === "tasks" || kind === "task") {
        if (!this.tasks || nonce !== this.tasks.nonce || this.tasks.expires < Date.now()) throw new Error("Menu tugas kedaluwarsa. Gunakan /execute.");
        if (kind === "tasks") { await this.taskPage(ctx, index); return; }
        if (this.execution.busy) throw new Error("Eksekusi sedang berlangsung.");
        const task = this.tasks.items[index];
        if (!task || dependencyStatus(task) !== "ELIGIBLE" || !this.selected) throw new Error("Hanya tugas Ready dengan dependensi terpenuhi dan Model terpilih yang dapat dijalankan.");
        this.confirmation = { nonce: crypto.randomUUID().slice(0, 8), task, model: this.selected, expires: Date.now() + 5 * 60_000 };
        await this.send(ctx, `KONFIRMASI EKSEKUSI LOKAL\n\nRepository: ${task.project.full_name}\nIssue: #${task.item.number}\nJudul: ${task.item.title}\nModel: ${this.selected}\nBranch: ai/issue-${task.item.number}\n\nSetujui clone terisolasi dari Repository ini sebagai workspace pertama/uji. Isi issue dan kode Repository dikirim ke gateway 9Router Anda. Alat shell/deployment dinonaktifkan. Perubahan tetap lokal; tidak ada Commit/Push/merge. Workspace yang memiliki perubahan akan ditolak.\n\nKelayakan dan isi issue akan diperiksa ulang. Konfirmasi ini kedaluwarsa dalam 5 menit.`);
        const keyboard = new InlineKeyboard();
        if (this.buttonEnabled(ctx, "ai_execute_confirm")) keyboard.text("Konfirmasi eksekusi", `ai:confirm:${this.confirmation.nonce}`);
        if (this.buttonEnabled(ctx, "ai_cancel")) keyboard.text("Batal", `ai:cancel:${this.confirmation.nonce}`);
        if (keyboard.inline_keyboard.length) await ctx.reply("Izinkan eksekusi di workspace terisolasi ini?", { reply_markup: keyboard });
        return;
      }
      throw new Error("Tombol AI tidak dikenal. Gunakan /start.");
    } catch (error) {
      await this.send(ctx, redact(error instanceof Error ? error.message : "Permintaan AI gagal."));
    }
  }

  private async modelPage(ctx: Context, page: number) {
    const state = this.models!;
    const total = Math.max(1, Math.ceil(state.ids.length / 6));
    if (page >= total) throw new Error("Halaman Model tidak valid.");
    const keyboard = new InlineKeyboard();
    const entries = state.ids.slice(page * 6, page * 6 + 6);
    if (this.buttonEnabled(ctx, "ai_model_select")) entries.forEach((id, offset) => keyboard.text(id.slice(0, 60), `ai:select:${state.nonce}:${page * 6 + offset}`).row());
    if (this.buttonEnabled(ctx, "ai_model_page") && page > 0) keyboard.text("Sebelumnya", `ai:models:${state.nonce}:${page - 1}`);
    if (this.buttonEnabled(ctx, "ai_model_page") && page + 1 < total) keyboard.text("Berikutnya", `ai:models:${state.nonce}:${page + 1}`);
    await this.send(ctx, `MODEL 9ROUTER (${page + 1}/${total})\nTerpilih: ${this.selected || "Tidak ada"}\n\n${entries.join("\n") || "Tidak ada Model. Atur NINE_ROUTER_DEFAULT_MODEL jika penemuan Model tidak didukung."}`);
    if (keyboard.inline_keyboard.some((row) => row.length)) await ctx.reply("Pilih Model yang akan digunakan:", { reply_markup: keyboard });
  }

  private async taskPage(ctx: Context, page: number) {
    const state = this.tasks!;
    const total = Math.max(1, Math.ceil(state.items.length / 6));
    if (page >= total) throw new Error("Halaman tugas tidak valid.");
    const keyboard = new InlineKeyboard();
    const entries = state.items.slice(page * 6, page * 6 + 6);
    entries.forEach((task, offset) => {
      if (this.buttonEnabled(ctx, "ai_task_select") && dependencyStatus(task) === "ELIGIBLE") keyboard.text(`${task.project.full_name} #${task.item.number}`.slice(0, 60), `ai:task:${state.nonce}:${page * 6 + offset}`).row();
    });
    if (this.buttonEnabled(ctx, "ai_task_page") && page > 0) keyboard.text("Sebelumnya", `ai:tasks:${state.nonce}:${page - 1}`);
    if (this.buttonEnabled(ctx, "ai_task_page") && page + 1 < total) keyboard.text("Berikutnya", `ai:tasks:${state.nonce}:${page + 1}`);
    await this.send(ctx, `TUGAS READY (${page + 1}/${total})\n\n${entries.map((task) => `${task.project.full_name} #${task.item.number}: ${task.item.title}\nDependensi: ${dependencyStatus(task) === "ELIGIBLE" ? "Terpenuhi" : dependencyStatus(task) === "BLOCKED" ? "Terhambat" : "Belum diketahui"}`).join("\n\n") || "Tidak ada issue Ready."}\n\nHanya tugas yang memenuhi syarat yang dapat dipilih.`);
    if (keyboard.inline_keyboard.some((row) => row.length)) await ctx.reply("Pilih tugas untuk dikonfirmasi:", { reply_markup: keyboard });
  }
}
