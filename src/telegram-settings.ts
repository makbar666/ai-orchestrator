import { lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

export const telegramSettingDefinitions = {
  commands: [
    ["start", "Menu utama"], ["status", "Status sistem"], ["projects", "Repository"],
    ["tasks", "Issue terbuka"], ["ready", "Issue Ready"], ["next", "Tugas berikutnya"],
    ["queue", "Antrean tugas"], ["run", "Mulai Scheduler"], ["pause", "Jeda Scheduler"],
    ["resume", "Lanjutkan Scheduler"], ["stop", "Hentikan AI"], ["help", "Bantuan"],
    ["ai", "Status AI"], ["models", "Daftar Model"], ["model", "Pilih Model"],
    ["execute", "Jalankan tugas"], ["logs", "Log eksekusi"], ["result", "Hasil terakhir"],
    ["git", "Tinjauan Git"], ["diff", "Diff Git"], ["commit", "Commit"],
    ["push", "Push"], ["pr", "Pull Request"], ["close", "Tutup Issue"],
  ],
  buttons: [
    ["status", "Status Sistem"], ["projects", "Repository"], ["ready", "Tugas Ready"],
    ["next", "Tugas Berikutnya"], ["run", "Jalankan Scheduler"], ["pause", "Jeda Scheduler"],
    ["ai", "Status AI"], ["models", "Pilih Model"], ["execute", "Jalankan Tugas"],
    ["stop", "Hentikan AI"], ["logs", "Log Eksekusi"], ["result", "Hasil Terakhir"],
    ["git", "Tinjauan Git"], ["git_diff", "Lihat Perubahan"], ["git_commit", "Commit"],
    ["git_push", "Push ke GitHub"], ["git_commit_push", "Commit & Push"],
    ["git_pr", "Buat Pull Request"], ["git_save", "Simpan untuk Nanti"],
    ["git_revision", "Minta Revisi"], ["git_close", "Tutup Issue"],
    ["git_resume", "Lanjutkan Scheduler"], ["git_confirm", "Konfirmasi Git"],
    ["git_confirm_revision", "Konfirmasi revisi"], ["git_cancel", "Batal Git"],
    ["ai_model_page", "Halaman Model"], ["ai_model_select", "Pilih Model"],
    ["ai_task_page", "Halaman tugas"], ["ai_task_select", "Pilih tugas"],
    ["ai_execute_confirm", "Konfirmasi eksekusi"], ["ai_cancel", "Batal eksekusi"],
    ["auto_run_confirm", "Konfirmasi mode otomatis"],
    ["auto_resume_confirm", "Konfirmasi tinjauan"], ["auto_cancel", "Batal Scheduler"],
  ],
  notifications: [
    ["execution_start", "Eksekusi dimulai"], ["execution_success", "Eksekusi selesai"],
    ["execution_failure", "Eksekusi gagal atau dihentikan"],
    ["git_review", "Tinjauan Git diperlukan"], ["scheduler_error", "Scheduler gagal"],
    ["deployment", "Hasil deployment"],
    ["content_research", "Hasil riset konten"],
    ["content_generation", "Hasil produksi konten"],
    ["image_generation", "Hasil produksi gambar"],
  ],
} as const;

export type SettingGroup = keyof typeof telegramSettingDefinitions;
export type TelegramSettings = { version: 1 } & { [G in SettingGroup]: Record<(typeof telegramSettingDefinitions)[G][number][0], boolean> };

function defaults(): TelegramSettings {
  const group = (name: SettingGroup) => Object.fromEntries(telegramSettingDefinitions[name].map(([key]) => [key, true]));
  return { version: 1, commands: group("commands"), buttons: group("buttons"), notifications: group("notifications") } as TelegramSettings;
}

export function preset(name: "notification_only" | "full_control"): TelegramSettings {
  const result = defaults();
  if (name === "notification_only") {
    for (const key of Object.keys(result.commands)) result.commands[key as keyof typeof result.commands] = false;
    for (const key of Object.keys(result.buttons)) result.buttons[key as keyof typeof result.buttons] = false;
  }
  return result;
}

export function validateTelegramSettings(value: unknown): TelegramSettings {
  if (!value || typeof value !== "object" || (value as { version?: unknown }).version !== 1) throw new Error("Pengaturan Telegram tidak valid.");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).sort().join() !== "buttons,commands,notifications,version") throw new Error("Pengaturan Telegram tidak valid.");
  for (const group of ["commands", "buttons", "notifications"] as const) {
    const record = input[group];
    if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("Pengaturan Telegram tidak valid.");
    const expected = telegramSettingDefinitions[group].map(([key]) => key).sort();
    if (group === "notifications" && !("content_research" in record)) (record as Record<string, unknown>).content_research = true;
    if (group === "notifications" && !("content_generation" in record)) (record as Record<string, unknown>).content_generation = true;
    if (group === "notifications" && !("image_generation" in record)) (record as Record<string, unknown>).image_generation = true;
    if (Object.keys(record).sort().join() !== expected.join() || Object.values(record).some((item) => typeof item !== "boolean")) {
      throw new Error("Pilihan pengaturan Telegram tidak valid.");
    }
  }
  return JSON.parse(JSON.stringify(value)) as TelegramSettings;
}

export class TelegramSettingsStore {
  private current = defaults();
  private updatedAt = 0;
  private writes: Promise<void> = Promise.resolve();
  private constructor(private path: string) {}

  static async open(workspaceRoot: string): Promise<TelegramSettingsStore> {
    const store = new TelegramSettingsStore(resolve(workspaceRoot, ".automation", "telegram-settings.json"));
    try {
      const file = await lstat(store.path);
      if (!file.isFile() || file.isSymbolicLink() || (file.mode & 0o077) || (process.getuid && file.uid !== process.getuid())) {
        throw new Error("Berkas pengaturan Telegram harus privat dan dimiliki user layanan.");
      }
      const raw = JSON.parse(await readFile(store.path, "utf8"));
      const legacy = raw?.notifications && typeof raw.notifications === "object" && !("content_research" in raw.notifications);
      store.current = validateTelegramSettings(raw);
      store.updatedAt = Math.floor(file.mtimeMs / 1000);
      if (legacy) await store.replace(store.current);
    } catch (error: any) {
      if (error.code !== "ENOENT") throw error;
    }
    return store;
  }

  snapshot(): TelegramSettings { return structuredClone(this.current); }
  get changedAt(): number { return this.updatedAt; }
  enabled(group: SettingGroup, key: string): boolean { return (this.current[group] as Record<string, boolean>)[key] === true; }

  async replace(value: unknown): Promise<TelegramSettings> {
    const next = validateTelegramSettings(value);
    const write = this.writes.then(async () => {
      const temporary = `${this.path}.${crypto.randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(next, null, 2), { mode: 0o600, flag: "wx" });
        await rename(temporary, this.path);
        this.current = next;
        this.updatedAt = Math.floor(Date.now() / 1000);
      } finally { await rm(temporary, { force: true }); }
    });
    this.writes = write.catch(() => {});
    await write;
    return this.snapshot();
  }
}
