import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import type { AIConfig } from "./config";
import { NineRouterClient } from "./nine-router";
import type { GeneratedContent } from "./content-generator";
import type { TokenUsage } from "./content-research";

export const imageOutputTypes = ["Instagram Feed", "Carousel Cover", "Carousel Slide", "Poster", "Thumbnail", "Image Prompt Only"] as const;
export const imageRatios = ["1:1", "4:5", "9:16", "16:9"] as const;
export const imageStyles = ["Profesional", "Minimalis", "Modern", "Flat Illustration", "Realistic", "Clean Business"] as const;
export type ImageSource = { contentJobId: string; contentTitle: string; version: number; result: GeneratedContent; versionCreatedAt: string };
export type ImageInput = { title: string; outputType: (typeof imageOutputTypes)[number]; ratio: (typeof imageRatios)[number]; style: (typeof imageStyles)[number]; brandNotes: string; instructions: string; model: string };
export type ImageVersion = {
  number: number; createdAt: string; model: string; finalPrompt: string; filePath?: string; mimeType?: "image/png" | "image/jpeg" | "image/webp";
  metadata: { provider: "9Router"; model: string; size: string | null; outputType: ImageInput["outputType"]; ratio: ImageInput["ratio"]; bytes: number | null };
  usage: TokenUsage | null; review: "pending" | "approved" | "rejected" | "revision_requested"; revisionRequest?: string;
};
export type ImageJob = ImageInput & {
  id: string; source: ImageSource; status: "draft" | "backlog" | "queued" | "running" | "review" | "failed";
  scheduledAt?: string; error?: string; versions: ImageVersion[]; createdAt: string; updatedAt: string;
};
type ImageState = { version: 1; enabled: boolean; timeZone: string; runningId?: string; jobs: ImageJob[] };
export type ImageNotice = { message: string; filePath?: string; mimeType?: ImageVersion["mimeType"] };

function validText(value: unknown, max: number, required = true): value is string {
  return typeof value === "string" && (!required || !!value.trim()) && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
}
function validZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 80) return false;
  try { new Intl.DateTimeFormat("id-ID", { timeZone: value }); return true; } catch { return false; }
}
function validContent(value: unknown): value is GeneratedContent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as GeneratedContent;
  return validText(result.title, 500) && Array.isArray(result.sections) && result.sections.length > 0 && result.sections.length <= 40
    && result.sections.every((section) => section && validText(section.heading, 500, false) && Array.isArray(section.paragraphs) && section.paragraphs.length <= 40 && section.paragraphs.every((line) => validText(line, 8000))
      && Array.isArray(section.bullets) && section.bullets.length <= 40 && section.bullets.every((line) => validText(line, 2000)));
}
function validateInput(value: unknown): ImageInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Data gambar tidak valid.");
  const row = value as Record<string, unknown>;
  if (!validText(row.title, 256) || !imageOutputTypes.includes(row.outputType as ImageInput["outputType"])
    || !imageRatios.includes(row.ratio as ImageInput["ratio"]) || !imageStyles.includes(row.style as ImageInput["style"])
    || !validText(row.brandNotes, 2000, false) || !validText(row.instructions, 3000, false) || !validText(row.model, 256, false)) throw new Error("Pengaturan gambar tidak valid.");
  if (row.outputType !== "Image Prompt Only" && !row.model) throw new Error("Pilih Model gambar yang tersedia.");
  return { title: row.title.trim(), outputType: row.outputType as ImageInput["outputType"], ratio: row.ratio as ImageInput["ratio"], style: row.style as ImageInput["style"], brandNotes: row.brandNotes.trim(), instructions: row.instructions.trim(), model: row.model.trim() };
}
function validUsage(value: unknown): value is TokenUsage {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return ["promptTokens", "completionTokens", "totalTokens"].every((key) => row[key] === null || (Number.isSafeInteger(row[key]) && Number(row[key]) >= 0));
}
function imageSize(ratio: ImageInput["ratio"]): string {
  return { "1:1": "1024x1024", "4:5": "1024x1280", "9:16": "1024x1792", "16:9": "1792x1024" }[ratio];
}
function outputLabel(value: ImageInput["outputType"]): string {
  return { "Instagram Feed": "Feed Instagram", "Carousel Cover": "Sampul Carousel", "Carousel Slide": "Slide Carousel", Poster: "Poster", Thumbnail: "Gambar Mini", "Image Prompt Only": "Prompt Gambar Saja" }[value];
}
function styleLabel(value: ImageInput["style"]): string {
  return { Profesional: "Profesional", Minimalis: "Minimalis", Modern: "Modern", "Flat Illustration": "Ilustrasi Datar", Realistic: "Realistis", "Clean Business": "Bisnis Rapi" }[value];
}
function sourceText(source: ImageSource): string {
  return [source.result.title, ...source.result.sections.flatMap((section) => [section.heading, ...section.paragraphs, ...section.bullets.map((item) => `• ${item}`)])].filter(Boolean).join("\n\n");
}
function extension(mime: ImageVersion["mimeType"]): string { return mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png"; }
function imageError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/configure NINE_ROUTER|NINE_ROUTER_BASE_URL/i.test(message)) return "Pengaturan koneksi 9Router belum lengkap.";
  const status = /9Router HTTP (\d+)/i.exec(message)?.[1];
  if (status === "401" || status === "403") return "9Router menolak API key atau akses Model gambar.";
  if (status === "404" || status === "405" || status === "501") return "Endpoint atau Model gambar tidak tersedia di 9Router.";
  if (status === "429") return "Batas penggunaan 9Router tercapai. Coba lagi nanti.";
  if (/request failed|timed out/i.test(message)) return "Koneksi ke 9Router gagal atau melewati batas waktu.";
  return message.replace(/Bearer\s+\S+/gi, "[REDACTED]") || "Produksi gambar gagal.";
}

export class ImageGenerator {
  private state: ImageState = { version: 1, enabled: false, timeZone: "Asia/Makassar", jobs: [] };
  private writes: Promise<void> = Promise.resolve();
  private busy = false;
  private constructor(private root: string, private path: string, private ai: () => AIConfig, private notify: (notice: ImageNotice) => Promise<void>) {}

  static async open(root: string, ai: () => AIConfig, notify: (notice: ImageNotice) => Promise<void>): Promise<ImageGenerator> {
    const actualRoot = await realpath(root);
    const store = new ImageGenerator(actualRoot, resolve(actualRoot, ".automation", "image-generation.json"), ai, notify);
    try {
      const file = await lstat(store.path);
      if (!file.isFile() || file.isSymbolicLink() || (file.mode & 0o077) || (process.getuid && file.uid !== process.getuid())) throw new Error("Berkas generator gambar harus privat dan dimiliki user layanan.");
      const data = JSON.parse(await readFile(store.path, "utf8")) as ImageState;
      if (data.version !== 1 || typeof data.enabled !== "boolean" || !validZone(data.timeZone) || !Array.isArray(data.jobs)
        || (data.runningId !== undefined && (typeof data.runningId !== "string" || !data.jobs.some((job) => job.id === data.runningId && job.status === "running")))
        || data.jobs.some((job) => !job || !/^[0-9a-f-]{36}$/i.test(job.id) || !validText(job.title, 256)
          || !imageOutputTypes.includes(job.outputType) || !imageRatios.includes(job.ratio) || !imageStyles.includes(job.style)
          || !validText(job.brandNotes, 2000, false) || !validText(job.instructions, 3000, false) || !validText(job.model, 256, false)
          || !job.source || !/^[0-9a-f-]{36}$/i.test(job.source.contentJobId) || !validText(job.source.contentTitle, 256) || !Number.isSafeInteger(job.source.version) || job.source.version < 1
          || !validText(job.source.versionCreatedAt, 64) || !validContent(job.source.result)
          || !["draft", "backlog", "queued", "running", "review", "failed"].includes(job.status)
          || (job.status === "queued" && !Number.isFinite(Date.parse(job.scheduledAt ?? ""))) || !Array.isArray(job.versions)
          || job.versions.some((version, index) => !version || version.number !== index + 1 || !validText(version.model, 256, false)
            || !validText(version.finalPrompt, 30_000) || !["pending", "approved", "rejected", "revision_requested"].includes(version.review)
            || (version.usage !== null && !validUsage(version.usage)) || !version.metadata || version.metadata.provider !== "9Router"
            || (version.filePath !== undefined && (version.filePath !== `generated-images/${job.id}/${version.number}.png` && version.filePath !== `generated-images/${job.id}/${version.number}.jpg` && version.filePath !== `generated-images/${job.id}/${version.number}.webp`))
            || (version.filePath !== undefined && !["image/png", "image/jpeg", "image/webp"].includes(version.mimeType ?? ""))))) throw new Error("Berkas generator gambar tidak valid. Periksa secara manual.");
      store.state = data;
    } catch (error: any) { if (error.code !== "ENOENT") throw error; }
    const interrupted = store.state.jobs.filter((job) => job.status === "running");
    const wasEnabled = store.state.enabled;
    store.state.enabled = false;
    store.state.runningId = undefined;
    for (const job of interrupted) { job.status = "failed"; job.error = "Proses terputus saat layanan dimulai ulang. Jalankan ulang secara manual."; job.updatedAt = new Date().toISOString(); }
    if (interrupted.length || wasEnabled) await store.save();
    return store;
  }

  snapshot(): ImageState { return structuredClone(this.state); }
  async models(): Promise<{ ids: string[]; discovered: boolean }> {
    try { return await new NineRouterClient(this.ai()).imageModels(); }
    catch (error) { throw new Error(imageError(error)); }
  }
  private async save(): Promise<void> {
    const contents = JSON.stringify(this.state, null, 2);
    const write = this.writes.then(async () => {
      const temporary = `${this.path}.${crypto.randomUUID()}.tmp`;
      try { await writeFile(temporary, contents, { mode: 0o600, flag: "wx" }); await rename(temporary, this.path); }
      finally { await rm(temporary, { force: true }); }
    });
    this.writes = write.catch(() => {}); await write;
  }
  private find(id: string): ImageJob { const job = this.state.jobs.find((item) => item.id === id); if (!job) throw new Error("Pekerjaan gambar tidak ditemukan."); return job; }
  async settings(enabled: boolean, timeZone: string): Promise<void> {
    if (!validZone(timeZone)) throw new Error("Zona waktu IANA tidak valid.");
    if (enabled && !(await this.models()).ids.length) throw new Error("Aktifkan Scheduler setelah Model gambar 9Router tersedia.");
    this.state.enabled = enabled; this.state.timeZone = timeZone; await this.save();
  }
  async create(source: ImageSource, input: unknown, mode: "run_now" | "scheduled" | "backlog", scheduledAt?: string): Promise<void> {
    const fields = validateInput(input);
    if (!["run_now", "scheduled", "backlog"].includes(mode)) throw new Error("Mode produksi gambar tidak valid.");
    if (mode === "scheduled" && (!Number.isFinite(Date.parse(scheduledAt ?? "")) || new Date(scheduledAt!).toISOString() !== scheduledAt || Date.parse(scheduledAt!) <= Date.now())) throw new Error("Waktu jadwal harus di masa depan.");
    const now = new Date().toISOString();
    const job: ImageJob = { ...fields, id: crypto.randomUUID(), source: structuredClone(source), status: mode === "scheduled" ? "queued" : mode === "backlog" ? "backlog" : "draft", ...(mode === "scheduled" ? { scheduledAt } : {}), versions: [], createdAt: now, updatedAt: now };
    this.state.jobs.unshift(job); await this.save();
    if (mode === "run_now") await this.run(job);
  }
  async backlog(id: string): Promise<void> { const job = this.find(id); if (job.status === "running") throw new Error("Gambar sedang diproses."); job.status = "backlog"; job.scheduledAt = undefined; job.error = undefined; job.updatedAt = new Date().toISOString(); await this.save(); }
  async schedule(id: string, at: string): Promise<void> {
    const job = this.find(id); if (job.status === "running") throw new Error("Gambar sedang diproses.");
    if (!Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at || Date.parse(at) <= Date.now()) throw new Error("Waktu jadwal harus di masa depan.");
    job.status = "queued"; job.scheduledAt = at; job.error = undefined; job.updatedAt = new Date().toISOString(); await this.save();
  }
  async cancel(id: string): Promise<void> { const job = this.find(id); if (job.status !== "queued") throw new Error("Gambar tidak ada dalam antrean."); job.status = "backlog"; job.scheduledAt = undefined; job.updatedAt = new Date().toISOString(); await this.save(); }
  async review(id: string, number: number, decision: ImageVersion["review"], revisionRequest?: string): Promise<void> {
    const job = this.find(id), version = job.versions.find((item) => item.number === number);
    if (!version || version.review !== "pending") throw new Error("Versi gambar tidak menunggu tinjauan.");
    if (decision === "pending" || (decision === "revision_requested" && !validText(revisionRequest, 3000))) throw new Error("Instruksi revisi tidak valid.");
    version.review = decision; if (decision === "revision_requested") version.revisionRequest = revisionRequest!.trim(); job.updatedAt = new Date().toISOString(); await this.save();
  }
  async runNow(id: string): Promise<void> { const job = this.find(id); if (job.status === "running" || this.busy || this.state.runningId) throw new Error("Pekerjaan gambar lain sedang berjalan."); await this.run(job); }
  async regenerate(id: string, versionNumber?: number): Promise<void> {
    const job = this.find(id), previous = versionNumber ? job.versions.find((item) => item.number === versionNumber) : job.versions.at(-1);
    if (job.status === "running" || this.busy || this.state.runningId) throw new Error("Pekerjaan gambar lain sedang berjalan.");
    if (versionNumber && previous?.review !== "revision_requested") throw new Error("Versi gambar belum memiliki permintaan revisi.");
    await this.run(job, previous?.review === "revision_requested" ? previous.revisionRequest : undefined);
  }
  async tick(): Promise<void> {
    if (this.busy || !this.state.enabled) return;
    const job = this.state.jobs.filter((item) => item.status === "queued" && Date.parse(item.scheduledAt ?? "") <= Date.now()).sort((a, b) => Date.parse(a.scheduledAt!) - Date.parse(b.scheduledAt!))[0];
    if (job) await this.run(job);
  }
  private prompt(job: ImageJob, revisionRequest?: string): string {
    const prompt = [
      `Buat satu gambar jenis ${outputLabel(job.outputType)} untuk judul “${job.title}”.`,
      `Sumber konten yang telah disetujui: judul “${job.source.contentTitle}”, versi ${job.source.version}. Gunakan isi berikut sebagai sumber utama, pertahankan makna dan fakta, jangan menambah klaim baru:`,
      sourceText(job.source),
      `Rasio aspek: ${job.ratio}. Gaya visual: ${styleLabel(job.style)}.`,
      job.brandNotes ? `Catatan brand/visual: ${job.brandNotes}` : "",
      job.instructions ? `Instruksi gambar: ${job.instructions}` : "",
      revisionRequest ? `Permintaan revisi: ${revisionRequest}` : "",
      "Jangan membuat teks kecil yang sulit dibaca. Hindari watermark, logo pihak ketiga, dan elemen yang tidak disebutkan.",
    ].filter(Boolean).join("\n\n");
    if (prompt.length > 30_000) throw new Error("Konten sumber terlalu panjang untuk satu prompt gambar.");
    return prompt;
  }
  private async storeImage(job: ImageJob, number: number, bytes: Uint8Array, mime: NonNullable<ImageVersion["mimeType"]>): Promise<string> {
    const automationDir = resolve(this.root, ".automation");
    try { const info = await lstat(automationDir); if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) || (process.getuid && info.uid !== process.getuid())) throw new Error("Direktori penyimpanan harus privat dan dimiliki user layanan."); }
    catch (error: any) { if (error.code !== "ENOENT") throw error; await mkdir(automationDir, { mode: 0o700 }); }
    const rootDir = resolve(automationDir, "generated-images"); await mkdir(rootDir, { recursive: true, mode: 0o700 });
    const rootInfo = await lstat(rootDir); if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || (rootInfo.mode & 0o077) || (process.getuid && rootInfo.uid !== process.getuid())) throw new Error("Direktori gambar harus privat.");
    const jobDir = resolve(rootDir, job.id); await mkdir(jobDir, { recursive: true, mode: 0o700 });
    const jobInfo = await lstat(jobDir); if (!jobInfo.isDirectory() || jobInfo.isSymbolicLink() || (jobInfo.mode & 0o077) || (process.getuid && jobInfo.uid !== process.getuid())) throw new Error("Direktori versi gambar tidak valid.");
    const ext = extension(mime), fileName = `${number}.${ext}`, destination = resolve(jobDir, fileName);
    const relativePath = relative(automationDir, destination);
    if (isAbsolute(relativePath) || relativePath.startsWith("..")) throw new Error("Lokasi file gambar tidak aman.");
    const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
    try { await writeFile(temporary, bytes, { mode: 0o600, flag: "wx" }); await rename(temporary, destination); }
    finally { await rm(temporary, { force: true }); }
    return relative(automationDir, destination);
  }
  async file(id: string, number: number): Promise<{ bytes: Uint8Array; mimeType: NonNullable<ImageVersion["mimeType"]>; filename: string }> {
    const job = this.find(id), version = job.versions.find((item) => item.number === number);
    if (!version?.filePath || !version.mimeType) throw new Error("File gambar tidak tersedia untuk versi ini.");
    const automationDir = resolve(this.root, ".automation"), imageRoot = resolve(automationDir, "generated-images"), jobDir = resolve(imageRoot, id);
    for (const directory of [automationDir, imageRoot, jobDir]) {
      const directoryInfo = await lstat(directory);
      if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) || (process.getuid && directoryInfo.uid !== process.getuid())) throw new Error("Direktori gambar tidak aman.");
    }
    const fullPath = resolve(automationDir, version.filePath), rel = relative(automationDir, fullPath);
    if (isAbsolute(rel) || rel.startsWith("..") || basename(fullPath) !== version.filePath.split(/[\\/]/).at(-1)) throw new Error("Lokasi gambar tidak valid.");
    const info = await lstat(fullPath);
    if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077) || info.size > 20 * 1024 * 1024) throw new Error("File gambar tidak aman atau ukurannya tidak valid.");
    return { bytes: new Uint8Array(await readFile(fullPath)), mimeType: version.mimeType, filename: `magetask-${id}-${number}.${extension(version.mimeType)}` };
  }
  private async run(job: ImageJob, revisionRequest?: string): Promise<void> {
    if (this.busy || this.state.runningId || job.status === "running") throw new Error("Pekerjaan gambar lain sedang berjalan.");
    this.busy = true;
    let notice: ImageNotice | undefined;
    try {
      job.status = "running"; this.state.runningId = job.id; job.scheduledAt = undefined; job.error = undefined; job.updatedAt = new Date().toISOString(); await this.save();
      const finalPrompt = this.prompt(job, revisionRequest), number = job.versions.length + 1;
      if (job.outputType === "Image Prompt Only") {
        job.versions.push({ number, createdAt: new Date().toISOString(), model: "", finalPrompt, metadata: { provider: "9Router", model: "", size: null, outputType: job.outputType, ratio: job.ratio, bytes: null }, usage: null, review: "pending" });
      } else {
        const router = new NineRouterClient(this.ai()), available = await router.imageModels();
        if (!available.ids.includes(job.model)) throw new Error(available.discovered ? "Model gambar 9Router yang dipilih tidak tersedia." : "Endpoint Model gambar 9Router tidak tersedia.");
        const size = imageSize(job.ratio), image = await router.generateImage(job.model, finalPrompt, size);
        const filePath = await this.storeImage(job, number, image.bytes, image.mimeType);
        job.versions.push({ number, createdAt: new Date().toISOString(), model: job.model, finalPrompt, filePath, mimeType: image.mimeType, metadata: { provider: "9Router", model: job.model, size, outputType: job.outputType, ratio: job.ratio, bytes: image.bytes.byteLength }, usage: null, review: "pending" });
      }
      job.status = "review";
      const version = job.versions.at(-1)!;
      notice = { message: `Gambar selesai: ${job.title}\n${outputLabel(job.outputType)} · ${job.ratio} · Versi ${version.number}\nSumber: ${job.source.contentTitle} versi ${job.source.version}${job.outputType === "Image Prompt Only" ? `\n\nPrompt akhir:\n${finalPrompt}` : ""}`, ...(version.filePath ? { filePath: resolve(this.root, ".automation", version.filePath), mimeType: version.mimeType } : {}) };
    } catch (error) {
      job.status = "failed"; job.error = imageError(error);
      notice = { message: `Produksi gambar gagal: ${job.title}\n${job.error}` };
    } finally {
      this.state.runningId = undefined; job.updatedAt = new Date().toISOString();
      try { await this.save(); } finally { this.busy = false; }
    }
    if (notice) try { await this.notify(notice); } catch { /* Hasil tetap tersimpan bila Telegram gagal. */ }
  }
}
