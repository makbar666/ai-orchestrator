import { Bot, InlineKeyboard, InputFile, type Context } from "grammy";
import { loadAIConfig, loadConfig, loadTelegramConfig } from "./config";
import { readFile, realpath } from "node:fs/promises";
import { ContentResearch } from "./content-research";
import { ContentGenerator } from "./content-generator";
import { ImageGenerator } from "./image-generator";
import { GitHubClient } from "./github";
import { dependencyStatus, priority, readTasks, type Task } from "./scheduler";
import { aiCommands, TelegramAI } from "./telegram-ai";
import { redact } from "./secrets";
import { AutomationState, excludedTask, type TicketSchedule } from "./automation-state";
import { reviewWorkspaceResolved } from "./workspace";
import { join, resolve } from "node:path";
import { GitManagement } from "./git-management";
import { gitCommands, TelegramGit } from "./telegram-git";
import { startDashboard, type DashboardBridge } from "./dashboard";
import { preset, telegramSettingDefinitions, TelegramSettingsStore, type TelegramSettings } from "./telegram-settings";

const help = "/start - Menu utama\n/status - Status sistem\n/projects - Repository\n/tasks - Issue terbuka\n/ready - Issue Ready\n/next - Kandidat berikutnya\n/queue - Antrean tugas otomatis\n/run - Konfirmasi mode otomatis\n/pause - Jeda tugas baru\n/resume - Konfirmasi tinjauan dan lanjutkan\n/ai - Status AI\n/models - Model tersedia\n/model <id> - Pilih Model\n/execute - Pilih dan konfirmasi satu issue Ready\n/stop - Hentikan eksekusi dan jeda\n/logs - Log eksekusi terbaru\n/result - Hasil terakhir\n/git - Tinjau perubahan lokal dan aksi Git\n/diff - Lihat diff Git\n/commit - Konfirmasi Commit lokal\n/push - Konfirmasi Push Branch AI\n/pr - Konfirmasi pembuatan Pull Request\n/close - Konfirmasi penutupan issue setelah merge\n/help - Daftar perintah";

function safe(value: unknown): string {
  return redact(value);
}

function menu(allowed: (key: string) => boolean, dashboardUrl: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const [key, label] of [
    ["status", "Status Sistem"], ["projects", "Repository"], ["ready", "Tugas Ready"],
    ["next", "Tugas Berikutnya"], ["run", "Jalankan Scheduler"], ["pause", "Jeda Scheduler"],
    ["ai", "Status AI"], ["models", "Pilih Model"], ["execute", "Jalankan Tugas"],
    ["stop", "Hentikan AI"], ["logs", "Log Eksekusi"], ["result", "Hasil Terakhir"],
    ["git", "Tinjauan Git"],
  ]) if (allowed(key)) {
    if (keyboard.inline_keyboard.length) keyboard.row();
    keyboard.text(label, key);
  }
  if (dashboardUrl) {
    if (keyboard.inline_keyboard.length) keyboard.row();
    keyboard.url("Buka Dasbor Web", dashboardUrl);
  }
  return keyboard;
}

function taskText(task: Task): string {
  const status = dependencyStatus(task);
  const dependency = status === "ELIGIBLE" ? "Terpenuhi (tidak ada penghambat GitHub terbuka)"
    : status === "BLOCKED" ? "Terhambat (ada penghambat GitHub terbuka)" : "Belum diketahui (belum diverifikasi)";
  return `Repository: ${safe(task.project.full_name)}\nIssue: #${task.item.number}\nJudul: ${safe(task.item.title)}\nPrioritas: ${priority(task.item) === "HIGH" ? "Tinggi" : priority(task.item) === "MEDIUM" ? "Sedang" : priority(task.item) === "LOW" ? "Rendah" : priority(task.item)}\nDependensi: ${dependency}\n${safe(task.item.html_url)}`;
}

async function reply(ctx: Context, message: string): Promise<void> {
  let remaining = safe(message);
  while (remaining.length) {
    let length = Math.min(3500, remaining.length);
    if (length < remaining.length && /[\uD800-\uDBFF]/.test(remaining[length - 1])) length--;
    await ctx.reply(remaining.slice(0, length), { link_preview_options: { is_disabled: true } });
    remaining = remaining.slice(length);
  }
}

async function main() {
  if (process.platform === "linux" && process.env.AI_ORCHESTRATOR_POLLING_LOCK !== "held") {
    throw new Error("Start the Linux bot with bun run telegram so the polling lock is held.");
  }
  const { botToken, adminId } = loadTelegramConfig();
  const config = loadConfig();
  const client = new GitHubClient(config);
  const bot = new Bot(botToken);
  const configuredWorkspaceRoot = process.env.WORKSPACE_ROOT?.trim() || "./workspaces";
  const state = await AutomationState.open(configuredWorkspaceRoot);
  const settings = await TelegramSettingsStore.open(configuredWorkspaceRoot);
  const workspaceRoot = await realpath(resolve(configuredWorkspaceRoot));
  const publicHost = process.env.DASHBOARD_PUBLIC_HOST?.trim().toLowerCase() ?? "";
  const dashboardUrl = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(publicHost) ? `https://${publicHost}` : "";
  const autoRepos = new Set((process.env.AI_AUTO_REPOS ?? "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean));
  if ([...autoRepos].some((name) => !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(name))) throw new Error("AI_AUTO_REPOS must contain explicit owner/repository names.");
  let enabled = false;
  const sendAdmin = async (message: string, signal?: AbortSignal) => {
    const clean = safe(message);
    for (let offset = 0; offset < clean.length; offset += 3500) {
      // grammY types its abort polyfill; Bun's native signal implements the consumed API.
      const telegramSignal = signal as unknown as Parameters<typeof bot.api.sendMessage>[3];
      await bot.api.sendMessage(adminId, clean.slice(offset, offset + 3500), { link_preview_options: { is_disabled: true } }, telegramSignal);
    }
  };
  const notifyAdmin = async (message: string, signal?: AbortSignal, kind = "execution_success"): Promise<boolean | void> => {
    if (!settings.enabled("notifications", kind)) return false;
    await sendAdmin(message, signal);
  };
  const buttonEnabled = (ctx: Context | undefined, key: string): boolean => {
    if (ctx && !ctx.chat) return true; // Web Dashboard retains its own controls.
    if (key === "notification_git_review") return settings.enabled("notifications", "git_review");
    return settings.enabled("buttons", key);
  };
  const gitManager = new GitManagement(config, client, workspaceRoot, autoRepos);
  const ai = new TelegramAI(client, config, reply, notifyAdmin, () => !enabled && !state.pending && !gitManager.active, async (task, model) => {
    if (!autoRepos.has(task.project.full_name.toLowerCase())) {
      void ai.executeAutomatic(task, model);
      return;
    }
    await state.reserve(task, model, join(workspaceRoot, `repo-${task.project.id}`));
    try {
      void ai.executeAutomatic(task, model).then((result) => completeTask(task, result)).catch(async () => {
        await state.interrupt("Eksekusi manual terputus. Periksa workspace sebelum melanjutkan.");
      });
    } catch (error) {
      await state.interrupt("Eksekusi manual tidak dapat dimulai. Periksa workspace sebelum melanjutkan.");
      throw error;
    }
  }, (ctx, key) => buttonEnabled(ctx, key));
  const research = await ContentResearch.open(configuredWorkspaceRoot, loadAIConfig, async (message) => {
    if (settings.enabled("notifications", "content_research")) await sendAdmin(message);
  });
  const contentGenerator = await ContentGenerator.open(configuredWorkspaceRoot, loadAIConfig, async (message) => {
    if (settings.enabled("notifications", "content_generation")) await sendAdmin(message);
  });
  const imageGenerator = await ImageGenerator.open(configuredWorkspaceRoot, loadAIConfig, async (notice) => {
    if (!settings.enabled("notifications", "image_generation")) return;
    if (notice.filePaths && notice.filePaths.length > 1) {
      try {
        const media: Parameters<typeof bot.api.sendMediaGroup>[1] = await Promise.all(notice.filePaths.slice(0, 10).map(async (file, index) => {
          const bytes = await readFile(file.filePath), ext = file.mimeType === "image/jpeg" ? "jpg" : file.mimeType === "image/webp" ? "webp" : "png";
          return { type: "photo", media: new InputFile(bytes, `magetask-${index + 1}.${ext}`), ...(index === 0 ? { caption: safe(notice.message).slice(0, 1000) } : {}) };
        }));
        await bot.api.sendMediaGroup(adminId, media); return;
      } catch { await sendAdmin(notice.message); return; }
    }
    const imageFile = notice.filePaths?.[0] ?? (notice.filePath && notice.mimeType ? { filePath: notice.filePath, mimeType: notice.mimeType } : undefined);
    if (!imageFile) { await sendAdmin(notice.message); return; }
    try {
      const bytes = await readFile(imageFile.filePath);
      const extension = imageFile.mimeType === "image/jpeg" ? "jpg" : imageFile.mimeType === "image/webp" ? "webp" : "png";
      await bot.api.sendPhoto(adminId, new InputFile(bytes, `magetask.${extension}`), { caption: safe(notice.message).slice(0, 1000) });
    } catch { await sendAdmin(notice.message); }
  });
  const gitUi = new TelegramGit(state, gitManager, ai.execution, client, config, reply, notifyAdmin,
    async (message, keyboard) => { await bot.api.sendMessage(adminId, safe(message), keyboard.inline_keyboard.length ? { reply_markup: keyboard } : {}); },
    (ctx) => action(ctx, "resume"), buttonEnabled);
  let stopping = false;
  let generation = 0;
  let running = false;
  let lastCheck = "Belum pernah";
  let lastMonitorError = "Tidak ada";
  let timer: ReturnType<typeof setInterval> | undefined;
  let researchTimer: ReturnType<typeof setInterval> | undefined;
  let contentTimer: ReturnType<typeof setInterval> | undefined;
  let imageTimer: ReturnType<typeof setInterval> | undefined;
  let autoConfirmation: { kind: "run" | "resume"; nonce: string; model?: string; expires: number } | undefined;

  async function syncTelegramMenus(value: TelegramSettings): Promise<void> {
    await bot.api.setMyCommands(telegramSettingDefinitions.commands
      .filter(([key]) => value.commands[key])
      .map(([command, description]) => ({ command, description })), { scope: { type: "chat", chat_id: adminId } });
    if (dashboardUrl) await bot.api.setChatMenuButton({ chat_id: adminId, menu_button: { type: "web_app", text: "Buka Dasbor Web", web_app: { url: dashboardUrl } } });
  }

  async function updateTelegramSettings(input: unknown): Promise<TelegramSettings> {
    const previous = settings.snapshot();
    const requested = input && typeof input === "object" && "preset" in input
      ? (Object.keys(input).length === 1 && (input.preset === "notification_only" || input.preset === "full_control") ? preset(input.preset) : undefined)
      : input;
    if (!requested) throw new Error("Preset Telegram tidak valid.");
    const next = await settings.replace(requested);
    autoConfirmation = undefined;
    ai.clearPending();
    gitUi.clearPending();
    try { await syncTelegramMenus(next); }
    catch (error) {
      await settings.replace(previous);
      try { await syncTelegramMenus(previous); } catch { /* The next update retries Telegram registration. */ }
      throw error;
    }
    return next;
  }

  async function completeTask(task: Task, result: { status: string; result: string; workspace?: string }): Promise<void> {
    await state.finish(result.status as "Completed" | "Failed" | "Stopped" | "Timed out", result.result, result.workspace);
    enabled = false;
    generation++;
    try { await gitUi.notifyResult(); }
    catch { console.error("[WARN] Could not deliver Git review buttons. Use /git and /result."); }
  }

  function eligible(data: Awaited<ReturnType<typeof fetchSnapshot>>): Task[] {
    return data.ready.filter((task) => autoRepos.has(task.project.full_name.toLowerCase())
      && dependencyStatus(task) === "ELIGIBLE" && !excludedTask(task) && !state.hasAttempted(task)
      && (() => { const plan = state.scheduleFor(task.project.full_name, task.item.number);
        return !plan || plan.mode === "run_now" || (plan.mode === "scheduled" && Date.parse(plan.at!) <= Date.now()); })());
  }

  async function fetchSnapshot() {
    const projects = await client.projects();
    return { projects, ...await readTasks(client, projects, config.readyLabel) };
  }
  let pending: ReturnType<typeof fetchSnapshot> | undefined;
  function snapshot() {
    if (!pending) pending = fetchSnapshot().finally(() => { pending = undefined; });
    return pending;
  }

  async function tick(): Promise<void> {
    if (!enabled || running || stopping) return;
    running = true;
    const currentGeneration = generation;
    try {
      const data = await snapshot();
      if (!enabled || stopping || currentGeneration !== generation) return;
      lastCheck = new Date().toISOString();
      lastMonitorError = "Tidak ada";
      const candidate = eligible(data)[0];
      if (!candidate || state.pending || ai.execution.busy || gitManager.active) return;
      const model = ai.selectedModel();
      if (!model) throw new Error("Belum ada Model untuk eksekusi otomatis.");
      if (!enabled || currentGeneration !== generation || !eligible(data).some((task) => task.item.id === candidate.item.id && task.project.full_name === candidate.project.full_name)) return;
      await state.reserve(candidate, model, join(workspaceRoot, `repo-${candidate.project.id}`));
      if (!enabled || stopping || currentGeneration !== generation) {
        await state.finish("Stopped", "Dijeda setelah pemilihan, sebelum pengodean.");
        return;
      }
      const result = await ai.executeAutomatic(candidate, model);
      await completeTask(candidate, result);
    } catch {
      enabled = false;
      generation++;
      if (!ai.execution.busy) {
        try { await state.interrupt("Pengiriman tugas otomatis terputus. Periksa workspace dan log sebelum melanjutkan."); }
        catch { console.error("[WARN] Could not persist interrupted automatic task state."); }
      }
      lastMonitorError = "Pemilihan otomatis atau pembaruan status gagal. Scheduler dijeda; periksa /status, /result, dan workspace.";
      console.error("[WARN] Otomatis scheduler failed and paused. Raw errors omitted; inspect state and workspace.");
      try { await notifyAdmin(lastMonitorError, undefined, "scheduler_error"); } catch { /* Status remains available through /status. */ }
    } finally { running = false; }
  }

  bot.use(async (ctx, next) => {
    if (ctx.from?.id !== adminId || ctx.chat?.type !== "private" || ctx.chat.id !== adminId) {
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: "Akses ditolak. Gunakan chat pribadi administrator." });
      else if (ctx.message) await ctx.reply("Akses ditolak. Hanya chat pribadi administrator.");
      return;
    }
    await next();
  });

  async function action(ctx: Context, command: string): Promise<void> {
    if (gitCommands.includes(command)) { await gitUi.handle(ctx, command); return; }
    if (command === "result" && state.pending?.result) { await reply(ctx, state.pending.result); return; }
    if (aiCommands.includes(command) && command !== "stop") {
      const argument = ctx.message?.text?.split(/\s+/).slice(1).join(" ") ?? "";
      await ai.handle(ctx, command, argument);
      return;
    }
    if (command === "start") {
      await ctx.reply("AI ORCHESTRATOR\n\nPengodean manual dan eksekusi berurutan dikendalikan administrator.\nPilih tindakan:", { reply_markup: menu((key) => buttonEnabled(ctx, key), dashboardUrl) });
      return;
    }
    if (command === "help") {
      await reply(ctx, help.split("\n").filter((line) => settings.enabled("commands", line.match(/^\/(\w+)/)?.[1] ?? "")).join("\n"));
      return;
    }
    if (command === "run") {
      if (enabled) { await reply(ctx, "Scheduler otomatis sudah berjalan."); return; }
      if (state.pending) { await reply(ctx, "Tugas menunggu tinjauan. Selesaikan workspace lalu gunakan /resume."); return; }
      if (ai.execution.busy || gitManager.active) { await reply(ctx, "Eksekusi atau aksi Git sedang berjalan. Tunggu hingga selesai."); return; }
      if (!autoRepos.size) { await reply(ctx, "Tetapkan daftar izin AI_AUTO_REPOS sebelum mengaktifkan eksekusi otomatis."); return; }
      const model = ai.selectedModel();
      if (!model) { await reply(ctx, "Pilih Model dengan /model sebelum mengaktifkan eksekusi otomatis."); return; }
      autoConfirmation = { kind: "run", nonce: crypto.randomUUID().slice(0, 12), model, expires: Date.now() + 5 * 60_000 };
      const keyboard = new InlineKeyboard();
      if (buttonEnabled(ctx, "auto_run_confirm")) keyboard.text("Konfirmasi mode otomatis", `auto:run:${autoConfirmation.nonce}`);
      if (buttonEnabled(ctx, "auto_cancel")) keyboard.text("Batal", `auto:cancel:${autoConfirmation.nonce}`);
      await ctx.reply(`Aktifkan eksekusi otomatis setiap 60 detik untuk ${[...autoRepos].join(", ")} menggunakan ${model}? Satu issue yang memenuhi syarat dijalankan setiap kali, lalu dijeda untuk ditinjau. Tidak ada penulisan ke GitHub.`, keyboard.inline_keyboard.length ? { reply_markup: keyboard } : undefined);
      return;
    }
    if (command === "pause") {
      enabled = false;
      generation++;
      autoConfirmation = undefined;
      await reply(ctx, "Scheduler: Dijeda. Eksekusi aktif berlanjut; gunakan /stop untuk membatalkannya.");
      return;
    }
    if (command === "resume") {
      const pendingTask = state.pending;
      if (!pendingTask || pendingTask.status === "running" || ai.execution.busy || gitManager.active) { await reply(ctx, "Belum ada tugas selesai yang siap dikonfirmasi tinjauannya."); return; }
      if ((pendingTask.outcome === "Completed" || pendingTask.result?.startsWith("AI EXECUTION COMPLETED") || pendingTask.result?.startsWith("EKSEKUSI AI SELESAI")) && !pendingTask.integrated) { await reply(ctx, "Verifikasi integrasi dan tutup issue melalui /git sebelum melanjutkan Scheduler."); return; }
      if (!await reviewWorkspaceResolved(workspaceRoot, pendingTask.workspace, pendingTask.issue)) { await reply(ctx, "Workspace tertunda masih memiliki perubahan atau berada di Branch issue. Tinjau, integrasikan, atau simpan perubahan, lalu kembalikan clone ke Branch dasar yang bersih sebelum /resume."); return; }
      autoConfirmation = { kind: "resume", nonce: crypto.randomUUID().slice(0, 12), expires: Date.now() + 5 * 60_000 };
      const keyboard = new InlineKeyboard();
      if (buttonEnabled(ctx, "auto_resume_confirm")) keyboard.text("Konfirmasi tinjauan dan lanjutkan", `auto:resume:${autoConfirmation.nonce}`);
      if (buttonEnabled(ctx, "auto_cancel")) keyboard.text("Batal", `auto:cancel:${autoConfirmation.nonce}`);
      await ctx.reply(`Konfirmasikan bahwa ${pendingTask.repository} #${pendingTask.issue} telah ditinjau dan workspace-nya diselesaikan dengan aman? Percobaan sebelumnya tidak akan diulang. Issue berikutnya yang memenuhi syarat dapat dimulai.`, keyboard.inline_keyboard.length ? { reply_markup: keyboard } : undefined);
      return;
    }
    if (command === "stop") {
      enabled = false;
      generation++;
      autoConfirmation = undefined;
      await reply(ctx, ai.execution.stop() ? "Scheduler dijeda; eksekusi aktif sedang dihentikan." : "Scheduler dijeda; tidak ada eksekusi aktif.");
      return;
    }
    if (command === "projects") {
      const projects = await client.projects();
      await reply(ctx, `REPOSITORY (${projects.length})\n\n${projects.map((project) => project.full_name).join("\n") || "Tidak ada Repository yang memenuhi syarat."}`);
      return;
    }
    if (command === "status") {
      let github = "Tidak tersedia";
      let counts = "Repository: UNKNOWN\nTugas Ready: UNKNOWN";
      try {
        const data = await snapshot();
        github = "Terhubung";
        counts = `Repository: ${data.projects.length}\nTugas Ready: ${data.ready.length}\nMemenuhi syarat: ${data.ready.filter((task) => dependencyStatus(task) === "ELIGIBLE").length}\nTerhambat: ${data.ready.filter((task) => dependencyStatus(task) === "BLOCKED").length}\nDependensi belum diketahui: ${data.ready.filter((task) => dependencyStatus(task) === "UNKNOWN").length}`;
      } catch { github = "Tidak tersedia (periksa konfigurasi, izin, jaringan, atau batas permintaan)"; }
      const pendingTask = state.pending;
      await reply(ctx, `AI ORCHESTRATOR\n\nSistem: Aktif\nGitHub: ${github}\nScheduler: ${enabled ? "Otomatis" : "Dijeda"}\nTugas aktif/tinjauan: ${pendingTask ? `${pendingTask.repository} #${pendingTask.issue} (${pendingTask.status === "running" ? "berjalan" : pendingTask.status === "review" ? "menunggu tinjauan" : "terputus"}; integrasi ${pendingTask.integrated ? "terverifikasi" : "tertunda"})` : "Tidak ada"}\nAksi Git: ${gitManager.active ? "Aktif" : "Siaga"}\nPemeriksaan berlangsung: ${running ? "Ya" : "Tidak"}\nAI Developer: ${ai.execution.busy ? "Aktif" : "Siaga"}\nAI Reviewer: Belum dikonfigurasi\n\n${counts}\nPemeriksaan Scheduler terakhir: ${lastCheck}\nPemberitahuan Scheduler: ${lastMonitorError}`);
      return;
    }
    const data = await snapshot();
    if (command === "queue") {
      const items = eligible(data);
      await reply(ctx, `ANTREAN OTOMATIS (${items.length})\n\n${items.map(taskText).join("\n\n") || "Tidak ada issue yang memenuhi syarat dan belum dicoba dalam AI_AUTO_REPOS."}`);
      return;
    }
    if (command === "next") {
      const first = data.ready[0];
      const eligible = data.ready.find((task) => dependencyStatus(task) === "ELIGIBLE");
      await reply(ctx, `KANDIDAT PRIORITAS BERIKUTNYA\n\n${first ? taskText(first) : "Tidak ada issue Ready."}\n\nKANDIDAT BERIKUTNYA YANG MEMENUHI SYARAT\n\n${eligible ? taskText(eligible) : "Tidak ada. Tugas terhambat dan yang belum diketahui dikecualikan."}\n\nKelayakan hanya mencakup penghambat GitHub bawaan. Tidak ada eksekusi.`);
      return;
    }
    const tasks = command === "ready" ? data.ready : data.tasks;
    await reply(ctx, `${command === "ready" ? "TUGAS READY" : "ISSUE TERBUKA"} (${tasks.length})\n\n${tasks.map(taskText).join("\n\n") || "Tidak ada issue yang cocok."}`);
  }

  for (const command of ["start", "status", "projects", "tasks", "ready", "next", "queue", "run", "pause", "resume", "stop", "help", ...gitCommands, ...aiCommands.filter((name) => name !== "stop")]) {
    bot.command(command, (ctx) => settings.enabled("commands", command) ? action(ctx, command) : reply(ctx, "Perintah Telegram ini dinonaktifkan. Buka Pengaturan Telegram di Dasbor Web."));
  }
  async function handleCallback(ctx: Context, command: string): Promise<void> {
    if (command.startsWith("ai:")) await ai.handle(ctx, "callback", command.slice(3));
    else if (command.startsWith("git:")) await gitUi.callback(ctx, command.slice(4));
    else if (command.startsWith("auto:")) {
      const [, kind, nonce] = command.split(":");
      const confirmation = autoConfirmation;
      if (!confirmation || nonce !== confirmation.nonce || confirmation.expires < Date.now()) { await reply(ctx, "Konfirmasi mode otomatis kedaluwarsa. Mulai lagi."); return; }
      autoConfirmation = undefined;
      if (kind === "cancel") { await reply(ctx, "Konfirmasi mode otomatis dibatalkan."); return; }
      if (kind !== confirmation.kind) { await reply(ctx, "Konfirmasi mode otomatis tidak valid."); return; }
      if (kind === "run") {
        if (enabled || state.pending || ai.execution.busy || confirmation.model !== ai.selectedModel()) { await reply(ctx, "Status Scheduler berubah. Gunakan /run lagi."); return; }
      } else {
        const pendingTask = state.pending;
        if (!pendingTask || pendingTask.status === "running" || ai.execution.busy || gitManager.active || ((pendingTask.outcome === "Completed" || pendingTask.result?.startsWith("AI EXECUTION COMPLETED") || pendingTask.result?.startsWith("EKSEKUSI AI SELESAI")) && !pendingTask.integrated) || !await reviewWorkspaceResolved(workspaceRoot, pendingTask.workspace, pendingTask.issue)) { await reply(ctx, "Status workspace, integrasi, atau Scheduler berubah. Tinjau sebelum /resume."); return; }
        await state.resolveReview();
      }
      enabled = true;
      generation++;
      await reply(ctx, "Scheduler otomatis diaktifkan. Satu tugas yang memenuhi syarat akan dimulai, lalu dijeda untuk tinjauan manual.");
      void tick();
    }
    else if (["status", "projects", "ready", "next", "queue", "run", "pause", "resume", "stop", ...gitCommands, ...aiCommands].includes(command)) await action(ctx, command);
    else await reply(ctx, "Aksi menu tidak dikenal. Gunakan /start untuk menu terbaru.");
  }
  function telegramCallbackAllowed(data: string, ctx: Context): boolean {
    if (settings.changedAt && (ctx.callbackQuery?.message?.date ?? 0) <= settings.changedAt) return false;
    if (data.startsWith("ai:")) {
      const kind = data.split(":")[1];
      const key = ({ models: "ai_model_page", select: "ai_model_select", tasks: "ai_task_page", task: "ai_task_select", confirm: "ai_execute_confirm", cancel: "ai_cancel" } as Record<string, string>)[kind];
      return Boolean(key) && buttonEnabled(ctx, key);
    }
    if (data.startsWith("git:")) {
      const kind = data.split(":")[1];
      const key = ({ diff: "git_diff", commit: "git_commit", push: "git_push", commit_push: "git_commit_push", pr: "git_pr", save: "git_save", revision: "git_revision", close: "git_close", resume: "git_resume", confirm: "git_confirm", confirm_revision: "git_confirm_revision", cancel: "git_cancel" } as Record<string, string>)[kind];
      return Boolean(key) && buttonEnabled(ctx, key);
    }
    if (data.startsWith("auto:")) {
      const kind = data.split(":")[1];
      if (kind === "cancel") return settings.enabled("buttons", "auto_cancel");
      return (kind === "run" || kind === "resume") && buttonEnabled(ctx, kind === "run" ? "auto_run_confirm" : "auto_resume_confirm");
    }
    return buttonEnabled(ctx, data);
  }
  bot.on("callback_query:data", async (ctx) => {
    if (!telegramCallbackAllowed(ctx.callbackQuery.data, ctx)) {
      await ctx.answerCallbackQuery({ text: "Tombol Telegram ini dinonaktifkan. Buka Dasbor Web." });
      return;
    }
    await ctx.answerCallbackQuery();
    await handleCallback(ctx, ctx.callbackQuery.data);
  });
  bot.on("message:text", async (ctx) => {
    if (buttonEnabled(ctx, "git_revision") && await gitUi.revisionText(ctx, ctx.message.text)) return;
    await reply(ctx, "Gunakan /help untuk melihat perintah yang tersedia.");
  });
  bot.catch(async ({ ctx }) => {
    console.error("[WARN] Telegram command failed. Raw errors are omitted to protect credentials.");
    if (ctx.from?.id === adminId && ctx.chat?.type === "private" && ctx.chat.id === adminId) {
      try { await reply(ctx, "Permintaan gagal. Periksa koneksi GitHub/Telegram, izin token, dan batas API. Coba lagi nanti."); }
      catch { console.error("[WARN] Could not deliver the error response to the administrator."); }
    }
  });

  const webContext = (cards: { text: string; buttons?: { text: string; data: string }[] }[], text = "") => ({
    message: { text },
    reply: async (message: string, options?: { reply_markup?: InlineKeyboard }) => {
      cards.push({
        text: safe(message),
        buttons: options?.reply_markup?.inline_keyboard.flat().filter((button) => "callback_data" in button)
          .map((button) => ({ text: button.text, data: (button as { callback_data: string }).callback_data })),
      });
      return {} as never;
    },
  }) as unknown as Context;
  const bridge: DashboardBridge = {
    research: () => research.snapshot(),
    researchModels: () => research.models(),
    content: () => contentGenerator.snapshot(),
    contentModels: () => contentGenerator.models(),
    contentAction: async (input) => {
      switch (input.action) {
        case "create": {
          const idea = research.snapshot().ideas.find((item) => item.id === input.researchId);
          const version = idea?.versions.find((item) => item.number === input.researchVersion && item.review === "approved");
          if (!idea || !version) throw new Error("Versi riset yang dipilih tidak lagi disetujui.");
          return contentGenerator.create({ researchId: idea.id, researchTitle: idea.title, version: version.number, result: version.result, sourceVersionCreatedAt: version.createdAt }, input.content, input.mode, input.scheduledAt);
        }
        case "backlog": return contentGenerator.backlog(input.id);
        case "schedule": return contentGenerator.schedule(input.id, input.scheduledAt);
        case "cancel": return contentGenerator.cancel(input.id);
        case "run_now": return contentGenerator.runNow(input.id);
        case "review": return contentGenerator.review(input.id, input.number, input.decision, input.revisionRequest);
        case "revise": return contentGenerator.revise(input.id);
        case "settings": return contentGenerator.settings(input.enabled, input.timeZone);
      }
    },
    images: () => imageGenerator.snapshot(),
    imageModels: () => imageGenerator.models(),
    imageVisionModels: () => imageGenerator.visionModels(),
    testImageVision: (model) => imageGenerator.testVisionModel(model),
    analyzeImageTemplate: (input) => imageGenerator.analyzeTemplateImages(input),
    imageModelReferenceSupport: (model) => imageGenerator.modelReferenceSupport(model),
    imageAction: async (input) => {
      switch (input.action) {
        case "create": {
          const job = contentGenerator.snapshot().jobs.find((item) => item.id === input.contentJobId);
          const version = job?.versions.find((item) => item.number === input.contentVersion && item.review === "approved");
          if (!job || !version) throw new Error("Versi konten yang dipilih tidak lagi disetujui.");
          return imageGenerator.create({ contentJobId: job.id, contentTitle: job.title, version: version.number, result: version.result, versionCreatedAt: version.createdAt }, input.image, input.mode, input.scheduledAt);
        }
        case "backlog": return imageGenerator.backlog(input.id);
        case "schedule": return imageGenerator.schedule(input.id, input.scheduledAt);
        case "cancel": return imageGenerator.cancel(input.id);
        case "run_now": return imageGenerator.runNow(input.id);
        case "review": return imageGenerator.review(input.id, input.number, input.decision, input.revisionRequest);
        case "regenerate": return input.imageIndex ? imageGenerator.regenerateImage(input.id, input.imageIndex) : imageGenerator.regenerate(input.id, input.number);
        case "settings": return imageGenerator.settings(input.enabled, input.timeZone);
        case "retry_failed": return imageGenerator.retryFailed(input.id);
        case "template_save": return imageGenerator.saveTemplate(input.template).then((id) => ({ id }));
        case "template_delete": return imageGenerator.deleteTemplate(input.id);
      }
    },
    imageFile: (id, version) => imageGenerator.file(id, version),
    imageTemplateFile: (id, assetId) => imageGenerator.templateFile(id, assetId),
    uploadImageTemplateFile: (id, bytes, mimeType, filename) => imageGenerator.uploadTemplateImage(id, bytes, mimeType, filename),
    researchAction: async (input) => {
      switch (input.action) {
        case "create": return research.create(input.idea);
        case "edit": return research.edit(input.id, input.idea);
        case "delete": return research.delete(input.id);
        case "backlog": return research.backlog(input.id);
        case "schedule": return research.schedule(input.id, input.scheduledAt);
        case "cancel": return research.cancel(input.id);
        case "review": return research.review(input.id, input.number, input.decision, input.revisionRequest);
        case "run_now": return research.runNow(input.id);
        case "settings": return research.settings(input.enabled, input.timeZone);
      }
    },
    researchDiscover: (input) => research.discover(input),
    async overview() {
      const data = await snapshot();
      const current = state.pending;
      return {
        projects: data.projects,
        tasks: data.tasks.map((task) => ({ repository: task.project.full_name, number: task.item.number, title: task.item.title, body: task.item.body ?? "", labels: task.item.labels, priority: priority(task.item), ready: data.ready.some((item) => item.item.id === task.item.id), url: task.item.html_url, schedule: state.scheduleFor(task.project.full_name, task.item.number), attempted: state.hasAttempted(task) })),
        schedules: state.schedules,
        projectCount: data.projects.length, taskCount: data.tasks.length,
        scheduler: enabled ? "Berjalan" : "Dijeda", model: ai.selectedModel() || "Belum dipilih",
        active: ai.execution.busy, pending: current, logs: ai.execution.logs(), result: current?.result ?? ai.execution.latest,
        activity: current?.history?.slice(-5) ?? [],
      };
    },
    async command(name, value) {
      const cards: { text: string; buttons?: { text: string; data: string }[] }[] = [];
      await action(webContext(cards, `/${name}${value ? ` ${value}` : ""}`), name);
      return cards;
    },
    async callback(data) {
      const cards: { text: string; buttons?: { text: string; data: string }[] }[] = [];
      await handleCallback(webContext(cards), data);
      return cards;
    },
    async revision(text) {
      const cards: { text: string; buttons?: { text: string; data: string }[] }[] = [];
      await gitUi.revisionText(webContext(cards), text);
      return cards;
    },
    telegramSettings: () => ({ definitions: telegramSettingDefinitions, settings: settings.snapshot() }),
    saveTelegramSettings: updateTelegramSettings,
    async checkTicketSchedule(repository: string, issue: number) {
      if (!config.repos.some((name) => name.toLowerCase() === repository.toLowerCase())) throw new Error("Repository tidak ada dalam daftar izin.");
      const project = (await client.projects()).find((item) => item.full_name.toLowerCase() === repository.toLowerCase());
      if (!project) throw new Error("Repository tidak tersedia.");
      const item = await client.issue(project, issue);
      const task: Task = { project, item };
      if (item.state !== "open" || item.pull_request || state.hasAttempted(task) || state.pending?.key === `${project.full_name.toLowerCase()}#${item.id}`) throw new Error("Tiket tidak tersedia atau sudah pernah dijalankan.");
    },
    async scheduleTicket(input: TicketSchedule) {
      await this.checkTicketSchedule(input.repository, input.issue);
      await state.setSchedule(input);
      generation++;
      if (enabled) void tick();
    },
    sendCode: (code) => sendAdmin(`Kode masuk Dashboard MageTask: ${code}. Berlaku 5 menit. Jangan bagikan kode ini.`),
  };
  const dashboard = startDashboard(config, bridge);

  async function stop() {
    if (stopping) return;
    stopping = true;
    enabled = false;
    generation++;
    ai.execution.stop();
    if (timer) clearInterval(timer);
    if (researchTimer) clearInterval(researchTimer);
    if (contentTimer) clearInterval(contentTimer);
    if (imageTimer) clearInterval(imageTimer);
    dashboard.stop();
    if (bot.isRunning()) await bot.stop();
  }
  const shutdown = () => { void stop().catch(() => console.error("[WARN] Telegram shutdown failed.")); };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  try {
    try { await syncTelegramMenus(settings.snapshot()); }
    catch { console.error("[WARN] Telegram menu registration failed. Retry after changing settings."); }
    await bot.start({
      drop_pending_updates: true,
      allowed_updates: ["message", "callback_query"],
      onStart: () => {
        console.log("[OK] Telegram connected. Scheduler: Paused. Administrator private chat only.");
        timer = setInterval(() => { void tick(); }, 60_000);
        researchTimer = setInterval(() => { void research.tick().catch(() => console.error("[WARN] Penyimpanan riset konten gagal.")); }, 60_000);
        contentTimer = setInterval(() => { void contentGenerator.tick().catch(() => console.error("[WARN] Penyimpanan produksi konten gagal.")); }, 60_000);
        imageTimer = setInterval(() => { void imageGenerator.tick().catch(() => console.error("[WARN] Penyimpanan produksi gambar gagal.")); }, 60_000);
        void research.tick().catch(() => console.error("[WARN] Penyimpanan riset konten gagal."));
        void contentGenerator.tick().catch(() => console.error("[WARN] Penyimpanan produksi konten gagal."));
        void imageGenerator.tick().catch(() => console.error("[WARN] Penyimpanan produksi gambar gagal."));
      },
    });
  } finally {
    await stop();
    process.removeListener("SIGINT", shutdown);
    process.removeListener("SIGTERM", shutdown);
  }
}

main().catch(() => {
  console.error("[ERROR] Telegram bot could not start or polling stopped. Check TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_ID, GITHUB_TOKEN, network access, and that only one bot instance is running. Raw errors are omitted to protect credentials.");
  process.exitCode = 1;
});
