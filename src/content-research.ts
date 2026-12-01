import { lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { AIConfig } from "./config";
import { NineRouterClient } from "./nine-router";

export type IdeaInput = {
  title: string; description: string; category: string; priority: "urgent" | "high" | "medium" | "low";
  targetAudience: string; customPrompt: string; model: string; referenceText: string; maxOutputTokens: number;
};
export type ResearchResult = {
  summary: string; keyInsights: string[]; targetAudience: string[]; painPoints: string[];
  contentAngles: string[]; derivedIdeas: string[]; formats: string[];
};
export type TokenUsage = { promptTokens: number | null; completionTokens: number | null; totalTokens: number | null };
export type ResearchVersion = {
  number: number; createdAt: string; model: string; result: ResearchResult; usage: TokenUsage;
  review: "pending" | "approved" | "rejected" | "revision_requested"; revisionRequest?: string;
};
export type ResearchIdea = IdeaInput & {
  id: string; status: "draft" | "backlog" | "queued" | "running" | "review" | "failed";
  scheduledAt?: string; error?: string; versions: ResearchVersion[]; createdAt: string; updatedAt: string;
};
type ResearchState = { version: 1; enabled: boolean; timeZone: string; runningId?: string; ideas: ResearchIdea[] };

function validText(value: unknown, max: number, required = true): value is string {
  return typeof value === "string" && (!required || !!value.trim()) && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
}
function validList(value: unknown): value is string[] { return Array.isArray(value) && value.length <= 16 && value.every((item) => validText(item, 1500)); }
function validZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 80) return false;
  try { new Intl.DateTimeFormat("id-ID", { timeZone: value }); return true; } catch { return false; }
}
function validUsage(value: unknown): value is TokenUsage {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return ["promptTokens", "completionTokens", "totalTokens"].every((key) => row[key] === null || (Number.isSafeInteger(row[key]) && Number(row[key]) >= 0));
}
export function parseResearchResult(value: unknown): ResearchResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Hasil riset tidak valid.");
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join() !== "contentAngles,derivedIdeas,formats,keyInsights,painPoints,summary,targetAudience"
    || !validText(row.summary, 5000) || !["keyInsights", "targetAudience", "painPoints", "contentAngles", "derivedIdeas", "formats"].every((key) => validList(row[key]))
    || !["keyInsights", "targetAudience", "contentAngles", "derivedIdeas", "formats"].every((key) => (row[key] as string[]).length > 0)) {
    throw new Error("Struktur hasil riset tidak valid.");
  }
  return row as ResearchResult;
}
export function parseResearchContent(content: string): unknown {
  let json = content.trim();
  if (json.startsWith("```")) {
    const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(json);
    if (!fence) throw new Error("Respons 9Router bukan JSON yang valid.");
    json = fence[1].trim();
  }
  try { return JSON.parse(json); }
  catch { throw new Error("Respons 9Router bukan JSON yang valid."); }
}
function validateInput(value: unknown): IdeaInput {
  if (!value || typeof value !== "object") throw new Error("Data ide tidak valid.");
  const row = value as Record<string, unknown>;
  if (!validText(row.title, 256) || !validText(row.description, 5000) || !validText(row.category, 100)
    || !["urgent", "high", "medium", "low"].includes(String(row.priority))
    || !validText(row.targetAudience, 1000) || !validText(row.customPrompt, 3000, false)
    || !validText(row.model, 256) || !validText(row.referenceText, 12000, false)
    || !Number.isSafeInteger(row.maxOutputTokens) || Number(row.maxOutputTokens) < 128 || Number(row.maxOutputTokens) > 8192) throw new Error("Isi ide tidak valid.");
  return { title: row.title.trim(), description: row.description.trim(), category: row.category.trim(), priority: row.priority,
    targetAudience: row.targetAudience.trim(), customPrompt: row.customPrompt.trim(), model: row.model.trim(),
    referenceText: row.referenceText.trim(), maxOutputTokens: row.maxOutputTokens } as IdeaInput;
}
function usage(value: unknown): TokenUsage {
  const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const count = (key: string) => Number.isSafeInteger(row[key]) && Number(row[key]) >= 0 ? Number(row[key]) : null;
  return { promptTokens: count("prompt_tokens"), completionTokens: count("completion_tokens"), totalTokens: count("total_tokens") };
}

export class ContentResearch {
  private state: ResearchState = { version: 1, enabled: false, timeZone: "Asia/Makassar", ideas: [] };
  private writes: Promise<void> = Promise.resolve();
  private busy = false;
  private constructor(private path: string, private ai: () => AIConfig, private notify: (message: string) => Promise<void>) {}

  static async open(root: string, ai: () => AIConfig, notify: (message: string) => Promise<void>): Promise<ContentResearch> {
    const store = new ContentResearch(resolve(root, ".automation", "content-research.json"), ai, notify);
    try {
      const file = await lstat(store.path);
      if (!file.isFile() || file.isSymbolicLink() || (file.mode & 0o077) || (process.getuid && file.uid !== process.getuid())) throw new Error("Berkas riset harus privat dan dimiliki user layanan.");
      const data = JSON.parse(await readFile(store.path, "utf8")) as ResearchState;
      if (data.version !== 1 || typeof data.enabled !== "boolean" || !validZone(data.timeZone) || !Array.isArray(data.ideas)
        || (data.runningId !== undefined && (typeof data.runningId !== "string" || !data.ideas.some((idea) => idea.id === data.runningId && idea.status === "running")))
        || data.ideas.some((idea) => !idea || (() => { try { validateInput(idea); return false; } catch { return true; } })()
          || typeof idea.id !== "string" || !/^[0-9a-f-]{36}$/i.test(idea.id)
          || !["draft", "backlog", "queued", "running", "review", "failed"].includes(idea.status)
          || (idea.status === "queued" && !Number.isFinite(Date.parse(idea.scheduledAt ?? "")))
          || !Array.isArray(idea.versions) || idea.versions.some((version, index) => !version || version.number !== index + 1
            || !["pending", "approved", "rejected", "revision_requested"].includes(version.review)
            || !validText(version.model, 256) || !validUsage(version.usage)
            || (() => { try { parseResearchResult(version.result); return false; } catch { return true; } })()))) throw new Error("Berkas riset tidak valid. Periksa secara manual.");
      store.state = data;
    } catch (error: any) { if (error.code !== "ENOENT") throw error; }
    const interrupted = store.state.ideas.filter((idea) => idea.status === "running");
    const wasEnabled = store.state.enabled;
    store.state.enabled = false;
    store.state.runningId = undefined;
    if (interrupted.length) {
      for (const idea of interrupted) { idea.status = "failed"; idea.error = "Proses terputus saat layanan dimulai ulang. Jalankan ulang secara manual."; idea.updatedAt = new Date().toISOString(); }
    }
    if (interrupted.length || wasEnabled) await store.save();
    return store;
  }

  snapshot(): ResearchState { return structuredClone(this.state); }
  private async modelsFor(config: AIConfig): Promise<{ ids: string[]; discovered: boolean }> {
    try {
      const listed = await new NineRouterClient(config).models();
      return !listed.ids.length && config.defaultModel ? { ids: [config.defaultModel], discovered: false } : listed;
    }
    catch (error) {
      if (config.defaultModel) return { ids: [config.defaultModel], discovered: false };
      throw error;
    }
  }
  async models(): Promise<{ ids: string[]; discovered: boolean }> { return this.modelsFor(this.ai()); }
  private async save(): Promise<void> {
    const contents = JSON.stringify(this.state, null, 2);
    const write = this.writes.then(async () => {
      const temporary = `${this.path}.${crypto.randomUUID()}.tmp`;
      try { await writeFile(temporary, contents, { mode: 0o600, flag: "wx" }); await rename(temporary, this.path); }
      finally { await rm(temporary, { force: true }); }
    });
    this.writes = write.catch(() => {}); await write;
  }
  private find(id: string): ResearchIdea { const idea = this.state.ideas.find((item) => item.id === id); if (!idea) throw new Error("Ide tidak ditemukan."); return idea; }
  async settings(enabled: boolean, timeZone: string): Promise<void> {
    if (!validZone(timeZone)) throw new Error("Zona waktu IANA tidak valid.");
    this.state.enabled = enabled; this.state.timeZone = timeZone; await this.save();
  }
  async create(input: IdeaInput): Promise<ResearchIdea> {
    const fields = validateInput(input); const now = new Date().toISOString();
    const idea: ResearchIdea = { ...fields, id: crypto.randomUUID(), status: "draft", versions: [], createdAt: now, updatedAt: now };
    this.state.ideas.unshift(idea); await this.save(); return structuredClone(idea);
  }
  async edit(id: string, input: IdeaInput): Promise<void> {
    const fields = validateInput(input); const idea = this.find(id);
    if (idea.status === "running") throw new Error("Ide sedang diproses.");
    Object.assign(idea, fields, { updatedAt: new Date().toISOString() }); await this.save();
  }
  async delete(id: string): Promise<void> {
    if (this.find(id).status === "running") throw new Error("Ide sedang diproses.");
    this.state.ideas = this.state.ideas.filter((item) => item.id !== id); await this.save();
  }
  async backlog(id: string): Promise<void> {
    const idea = this.find(id); if (idea.status === "running") throw new Error("Ide sedang diproses.");
    idea.status = "backlog"; idea.scheduledAt = undefined; idea.error = undefined; idea.updatedAt = new Date().toISOString(); await this.save();
  }
  async schedule(id: string, scheduledAt: string): Promise<void> {
    const idea = this.find(id); if (idea.status === "running") throw new Error("Ide sedang diproses.");
    if (!Number.isFinite(Date.parse(scheduledAt)) || new Date(scheduledAt).toISOString() !== scheduledAt || Date.parse(scheduledAt) <= Date.now()) throw new Error("Waktu jadwal harus di masa depan.");
    idea.status = "queued"; idea.scheduledAt = scheduledAt; idea.error = undefined; idea.updatedAt = new Date().toISOString(); await this.save();
  }
  async cancel(id: string): Promise<void> {
    const idea = this.find(id); if (idea.status !== "queued") throw new Error("Ide tidak ada dalam antrean.");
    idea.status = "backlog"; idea.scheduledAt = undefined; idea.updatedAt = new Date().toISOString(); await this.save();
  }
  async review(id: string, number: number, decision: ResearchVersion["review"], revisionRequest?: string): Promise<void> {
    const idea = this.find(id); const version = idea.versions.find((item) => item.number === number);
    if (!version || version.review !== "pending") throw new Error("Versi tidak menunggu tinjauan.");
    if (decision === "pending" || (decision === "revision_requested" && !validText(revisionRequest, 3000))) throw new Error("Instruksi revisi tidak valid.");
    version.review = decision; if (decision === "revision_requested") version.revisionRequest = revisionRequest!.trim();
    idea.updatedAt = new Date().toISOString(); await this.save();
  }
  async runNow(id: string): Promise<void> {
    const idea = this.find(id); if (idea.status === "running" || this.busy) throw new Error("Riset lain sedang berjalan.");
    await this.run(idea);
  }
  async tick(): Promise<void> {
    if (this.busy || !this.state.enabled) return;
    const idea = this.state.ideas.filter((item) => item.status === "queued" && Date.parse(item.scheduledAt ?? "") <= Date.now())
      .sort((a, b) => Date.parse(a.scheduledAt!) - Date.parse(b.scheduledAt!))[0];
    if (idea) await this.run(idea);
  }
  private async run(idea: ResearchIdea): Promise<void> {
    if (this.busy || this.state.runningId) throw new Error("Riset lain sedang berjalan.");
    this.busy = true;
    try {
      idea.status = "running"; this.state.runningId = idea.id; idea.scheduledAt = undefined; idea.error = undefined; idea.updatedAt = new Date().toISOString(); await this.save();
      const config = this.ai();
      const available = await this.modelsFor(config);
      if (!available.ids.includes(idea.model)) throw new Error(available.discovered
        ? "Model 9Router yang dipilih tidak tersedia." : "Model riset harus sama dengan NINE_ROUTER_DEFAULT_MODEL yang disetujui administrator.");
      const previous = idea.versions.at(-1);
      const revision = previous?.review === "revision_requested" ? `\nPermintaan revisi: ${previous.revisionRequest}` : "";
      const response = await fetch(`${config.baseUrl}/chat/completions`, {
        method: "POST", headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(90_000),
        body: JSON.stringify({ model: idea.model, max_tokens: idea.maxOutputTokens, stream: false, response_format: { type: "json_object" }, messages: [
          { role: "system", content: "Anda membantu riset dan perencanaan konten berdasarkan masukan pengguna saja. Anda tidak memiliki akses web. Jangan mengarang sumber atau mengklaim fakta telah diverifikasi melalui riset web. Balas hanya objek JSON mentah tanpa pagar kode Markdown atau komentar, dengan tepat kunci summary (string), keyInsights, targetAudience, painPoints, contentAngles, derivedIdeas, formats (semuanya array string). Gunakan Bahasa Indonesia. Jika bukti tidak cukup, nyatakan keterbatasannya dalam summary atau insight." },
          { role: "user", content: `Judul: ${idea.title}\nDeskripsi: ${idea.description}\nKategori: ${idea.category}\nPrioritas: ${idea.priority}\nTarget audiens: ${idea.targetAudience}\nInstruksi khusus: ${idea.customPrompt}\nTeks referensi: ${idea.referenceText}${revision}` },
        ] }),
      });
      if (!response.ok) throw new Error(`9Router HTTP ${response.status}.`);
      const envelope = await response.json() as { choices?: { message?: { content?: unknown } }[]; usage?: unknown };
      const content = envelope.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new Error("Respons 9Router tidak berisi JSON.");
      const result = parseResearchResult(parseResearchContent(content));
      idea.versions.push({ number: idea.versions.length + 1, createdAt: new Date().toISOString(), model: idea.model, result, usage: usage(envelope.usage), review: "pending" });
      idea.status = "review";
    } catch (error) {
      idea.status = "failed"; idea.error = error instanceof Error ? error.message.replace(/Bearer\s+\S+/gi, "[REDACTED]") : "Riset gagal.";
    } finally { this.state.runningId = undefined; idea.updatedAt = new Date().toISOString(); try { await this.save(); } finally { this.busy = false; } }
    const summary = idea.status === "review" ? idea.versions.at(-1)!.result.summary.slice(0, 700) : (idea.error ?? "Periksa detail kegagalan di dasbor.").slice(0, 500);
    try { await this.notify(`Riset konten ${idea.status === "review" ? "selesai" : "gagal"}: ${idea.title}\n${summary}\nAnalisis berdasarkan masukan, tanpa verifikasi web.`); }
    catch { /* Hasil tetap tersimpan walaupun Telegram gagal. */ }
  }
}
