import { newsDefaults, validateNewsConfig } from "./news-config";
import { loadTelegramConfig } from "./config";
export const NEWS_REPOSITORY = "makbar666/ai-orchestrator";
export const CONFIG_VARIABLE = "NEWS_MONITOR_CONFIG";
const STATE_VARIABLE = "NEWS_MONITOR_STATE";
export class NewsConfigurationError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
export function newsFailure(cause: unknown): NewsConfigurationError {
  return cause instanceof NewsConfigurationError ? cause : new NewsConfigurationError("NEWS_UNAVAILABLE", "News Monitor gagal. Periksa konfigurasi dan log layanan; pengiriman tidak diulang otomatis.");
}
let lastDiagnostic = "", lastDiagnosticAt = 0;
function logDiagnostic(error: NewsConfigurationError) {
  if (error.code !== lastDiagnostic || Date.now() - lastDiagnosticAt > 60_000) {
    console.warn(`[News Monitor] ${error.code}: ${error.message}`);
    lastDiagnostic = error.code; lastDiagnosticAt = Date.now();
  }
}
export type Article = { title: string; description: string; source: string; published: string; url: string; keys: string[] };
export type NewsHistory = { id: string; at: string; status: string; count: number; messageId?: number };
export type NewsState = { version: 1; lastExecution?: string; seen: Record<string, number>; history: NewsHistory[]; preview: Article[] };
let localRunning = false, localTicking = false;
async function localRun(mode: "scheduled" | "fetch" | "preview") {
  if (localRunning) throw new Error("Eksekusi lokal masih berjalan.");
  localRunning = true;
  try { const { runNews } = await import("./news-runner"); await runNews(mode, undefined, "local"); }
  finally { localRunning = false; }
}
export async function tickLocalNews() {
  if (localRunning || localTicking || !process.env.NEWS_GITHUB_TOKEN) return;
  localTicking = true;
  try {
    const store = new NewsStore();
    const config = await store.config();
    if (!config.enabled || config.executionMode !== "local") return;
    const state = await store.state();
    if (Date.now() < Date.parse(state.lastExecution ?? "1970-01-01") + config.intervalMinutes * 60000) return;
    await localRun("scheduled");
  } catch (cause) { logDiagnostic(newsFailure(cause)); }
  finally { localTicking = false; }
}
export function nextNewsSchedule(last: string | undefined, minutes: number, executionMode: "local" | "github", now = Date.now()): string {
  const earliest = last ? Date.parse(last) + minutes * 60000 : now;
  if (executionMode === "local") return new Date(earliest).toISOString();
  const halfHour = 30 * 60000;
  const slot = Math.ceil((earliest - 17 * 60000) / halfHour) * halfHour + 17 * 60000;
  return new Date(slot).toISOString();
}
export class NewsStore {
  constructor(private token = process.env.NEWS_GITHUB_TOKEN?.trim() ?? "") {}
  async request(path: string, method = "GET", payload?: unknown): Promise<any> {
    if (!this.token) throw new NewsConfigurationError("NEWS_TOKEN_MISSING", "NEWS_GITHUB_TOKEN belum dipasang pada proses ini. Pasang token di kredensial server untuk dasbor, atau GitHub Secret lingkungan news-monitor untuk workflow.");
    let response: Response;
    try { response = await fetch(`https://api.github.com/repos/${NEWS_REPOSITORY}${path}`, {
      method, headers: { Authorization: `Bearer ${this.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10", "Content-Type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload), redirect: "error", signal: AbortSignal.timeout(15000),
    }); } catch { throw new NewsConfigurationError("NEWS_GITHUB_NETWORK", "GitHub tidak dapat dihubungi dalam 15 detik. Periksa jaringan server atau runner; News Monitor tetap dihentikan."); }
    if (!response.ok) {
      const variable = path === `/actions/variables/${CONFIG_VARIABLE}` ? CONFIG_VARIABLE : path === `/actions/variables/${STATE_VARIABLE}` ? STATE_VARIABLE : undefined;
      if (response.status === 401) throw new NewsConfigurationError("NEWS_TOKEN_INVALID", "GitHub menolak NEWS_GITHUB_TOKEN (HTTP 401). Token mungkin tidak valid, kedaluwarsa, atau dicabut; ganti melalui penyimpanan kredensial aman.");
      if (response.status === 429 || response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0") throw new NewsConfigurationError("NEWS_GITHUB_RATE_LIMIT", `Batas API GitHub tercapai (HTTP ${response.status}). Tunggu hingga batas pulih; jangan mengulang pengiriman secara manual.`);
      if (response.status === 403) throw new NewsConfigurationError("NEWS_TOKEN_FORBIDDEN", `GitHub menolak izin (HTTP 403). Periksa akses token ke ${NEWS_REPOSITORY}, izin Variables: ${method === "GET" ? "read" : "write"}${path.includes("/dispatches") ? " serta Actions: write" : ""}, persetujuan organisasi/SSO, dan pembatasan API.`);
      if (response.status === 404) throw new NewsConfigurationError(variable ? "NEWS_VARIABLE_NOT_FOUND" : "NEWS_WORKFLOW_NOT_FOUND", variable
        ? `${variable} tidak ditemukan atau tidak dapat diakses (HTTP 404). Periksa Repository Variables, akses token ke ${NEWS_REPOSITORY}, dan izin Variables. Jangan reset state deduplikasi yang sudah ada.`
        : "Workflow news-monitor.yml tidak ditemukan atau tidak dapat diakses (HTTP 404). Periksa file di branch main dan izin Actions token.");
      if (response.status === 422 && path.includes("/dispatches")) throw new NewsConfigurationError("NEWS_DISPATCH_INVALID", "GitHub menolak pemicu workflow (HTTP 422). Periksa workflow_dispatch, input mode, dan branch main pada news-monitor.yml.");
      throw new NewsConfigurationError("NEWS_GITHUB_HTTP", `GitHub News Monitor tidak tersedia (HTTP ${response.status}). Periksa status GitHub dan pengaturan repository.`);
    }
    if (response.status === 204) return undefined;
    try { return await response.json(); } catch { throw new NewsConfigurationError("NEWS_GITHUB_RESPONSE", "Respons GitHub bukan JSON yang valid; News Monitor dihentikan."); }
  }
  async variable(name: string): Promise<string> { return (await this.request(`/actions/variables/${name}`)).value; }
  async config() {
    const raw = await this.variable(CONFIG_VARIABLE);
    try { return validateNewsConfig(JSON.parse(raw)); }
    catch { throw new NewsConfigurationError("NEWS_CONFIG_INVALID", "NEWS_MONITOR_CONFIG berisi JSON atau pengaturan yang tidak valid. Periksa format dan batas nilai di docs/NEWS_MONITOR.md; otomatisasi tetap OFF."); }
  }
  async state(): Promise<NewsState> {
    const raw = await this.variable(STATE_VARIABLE);
    let s: NewsState;
    try { s = JSON.parse(raw); } catch { throw new NewsConfigurationError("NEWS_STATE_INVALID", "NEWS_MONITOR_STATE bukan JSON yang valid. Periksa atau pulihkan state yang tersimpan; jangan kosongkan deduplikasi."); }
    if (!s || s.version !== 1 || !s.seen || typeof s.seen !== "object" || Array.isArray(s.seen) || Object.keys(s.seen).length > 450
      || Object.entries(s.seen).some(([k,v]) => !/^[a-f0-9]{64}$/.test(k) || !Number.isFinite(v))
      || !Array.isArray(s.history) || s.history.length > 20 || !Array.isArray(s.preview) || s.preview.length > 10
      || (s.lastExecution !== undefined && !Number.isFinite(Date.parse(s.lastExecution)))) throw new NewsConfigurationError("NEWS_STATE_INVALID", "Struktur NEWS_MONITOR_STATE tidak valid. Periksa atau pulihkan state yang tersimpan; jangan kosongkan deduplikasi.");
    return s;
  }
  async saveState(s: NewsState) {
    s.history = s.history.slice(-20);
    const value = JSON.stringify(s);
    if (Buffer.byteLength(value) > 45000) throw new NewsConfigurationError("NEWS_STATE_FULL", "NEWS_MONITOR_STATE melebihi 45 KB; pengiriman dihentikan agar deduplikasi tetap aman.");
    await this.request(`/actions/variables/${STATE_VARIABLE}`, "PATCH", { name: STATE_VARIABLE, value });
    if (await this.variable(STATE_VARIABLE) !== value) throw new NewsConfigurationError("NEWS_STATE_UNVERIFIED", "Pembacaan ulang NEWS_MONITOR_STATE tidak cocok setelah disimpan. Pengiriman dihentikan; periksa penulis state lain.");
  }
}
// Dashboard never writes delivery state: the serialized workflow is its only writer.
export async function newsDashboard(action?: any) {
  const store = new NewsStore();
  try {
  if (action) {
    if (action.action === "settings") {
      const c = validateNewsConfig(action.config);
      const existing = await store.config();
      if (existing.revision !== c.revision) throw new Error("Pengaturan berubah; muat ulang sebelum menyimpan.");
      c.revision = crypto.randomUUID();
      await store.request(`/actions/variables/${CONFIG_VARIABLE}`, "PATCH", { name: CONFIG_VARIABLE, value: JSON.stringify(c) });
    } else if (["fetch", "preview"].includes(action.action)) {
      const current = await store.config();
      if (!current.enabled) throw new Error("Aktifkan News Monitor sebelum mengambil berita.");
      if (current.executionMode === "local") await localRun(action.action);
      else await store.request("/actions/workflows/news-monitor.yml/dispatches", "POST", { ref: "main", inputs: { mode: action.action } });
    } else throw new Error("Tindakan berita tidak valid.");
  }
    const [config, state] = await Promise.all([store.config(), store.state()]);
    const nextExecution = config.enabled ? nextNewsSchedule(state.lastExecution, config.intervalMinutes, config.executionMode) : null;
    let localTelegramReady: boolean | null = null;
    if (config.executionMode === "local") {
      try { loadTelegramConfig(); localTelegramReady = true; } catch { localTelegramReady = false; }
    }
    return { config, state, available: true, nextExecution, scheduleDelayed: Boolean(nextExecution && Date.parse(nextExecution) < Date.now()), localRunning, localTelegramReady };
  } catch (error) {
    const failure = newsFailure(error);
    logDiagnostic(failure);
    if (action) throw error instanceof NewsConfigurationError ? failure : error;
    return { config: newsDefaults, state: null, available: false, nextExecution: null, error: failure.message, errorCode: failure.code };
  }
}
