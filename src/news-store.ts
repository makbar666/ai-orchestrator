import { newsDefaults, validateNewsConfig } from "./news-config";
export const NEWS_REPOSITORY = "makbar666/ai-orchestrator";
export const CONFIG_VARIABLE = "NEWS_MONITOR_CONFIG";
const STATE_VARIABLE = "NEWS_MONITOR_STATE";
export type Article = { title: string; description: string; source: string; published: string; url: string; keys: string[] };
export type NewsHistory = { id: string; at: string; status: string; count: number; messageId?: number };
export type NewsState = { version: 1; lastExecution?: string; seen: Record<string, number>; history: NewsHistory[]; preview: Article[] };
export class NewsStore {
  constructor(private token = process.env.NEWS_GITHUB_TOKEN ?? "") {}
  async request(path: string, method = "GET", payload?: unknown): Promise<any> {
    if (!this.token) throw new Error("Kredensial News Monitor belum tersedia.");
    const response = await fetch(`https://api.github.com/repos/${NEWS_REPOSITORY}${path}`, {
      method, headers: { Authorization: `Bearer ${this.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10", "Content-Type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload), redirect: "error", signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`GitHub News Monitor tidak tersedia (HTTP ${response.status}).`);
    return response.status === 204 ? undefined : response.json();
  }
  async variable(name: string): Promise<string> { return (await this.request(`/actions/variables/${name}`)).value; }
  async config() { return validateNewsConfig(JSON.parse(await this.variable(CONFIG_VARIABLE))); }
  async state(): Promise<NewsState> {
    const s = JSON.parse(await this.variable(STATE_VARIABLE)) as NewsState;
    if (s.version !== 1 || !s.seen || typeof s.seen !== "object" || Array.isArray(s.seen) || Object.keys(s.seen).length > 450
      || Object.entries(s.seen).some(([k,v]) => !/^[a-f0-9]{64}$/.test(k) || !Number.isFinite(v))
      || !Array.isArray(s.history) || s.history.length > 20 || !Array.isArray(s.preview) || s.preview.length > 10
      || (s.lastExecution !== undefined && !Number.isFinite(Date.parse(s.lastExecution)))) throw new Error("Status berita tidak valid; periksa secara manual.");
    return s;
  }
  async saveState(s: NewsState) {
    s.history = s.history.slice(-20);
    const value = JSON.stringify(s);
    if (Buffer.byteLength(value) > 45000) throw new Error("Penyimpanan berita terlalu penuh; pengiriman dihentikan.");
    await this.request(`/actions/variables/${STATE_VARIABLE}`, "PATCH", { name: STATE_VARIABLE, value });
    if (await this.variable(STATE_VARIABLE) !== value) throw new Error("Verifikasi penyimpanan berita gagal.");
  }
}
// Dashboard never writes delivery state: the serialized workflow is its only writer.
export async function newsDashboard(action?: any) {
  const store = new NewsStore();
  if (action) {
    if (action.action === "settings") {
      const c = validateNewsConfig(action.config);
      const existing = await store.config();
      if (existing.revision !== c.revision) throw new Error("Pengaturan berubah; muat ulang sebelum menyimpan.");
      c.revision = crypto.randomUUID();
      await store.request(`/actions/variables/${CONFIG_VARIABLE}`, "PATCH", { name: CONFIG_VARIABLE, value: JSON.stringify(c) });
    } else if (["fetch", "preview"].includes(action.action)) {
      if (!(await store.config()).enabled) throw new Error("Aktifkan News Monitor sebelum mengambil berita.");
      await store.request("/actions/workflows/news-monitor.yml/dispatches", "POST", { ref: "main", inputs: { mode: action.action } });
    } else throw new Error("Tindakan berita tidak valid.");
  }
  try {
    const [config, state] = await Promise.all([store.config(), store.state()]);
    return { config, state, available: true, nextExecution: config.enabled ? new Date(Math.max(Date.now(), Date.parse(state.lastExecution ?? "1970-01-01") + config.intervalMinutes * 60000)).toISOString() : null };
  } catch (error) {
    if (action) throw error;
    return { config: newsDefaults, state: null, available: false, nextExecution: null, error: "Konfigurasi atau status GitHub tidak tersedia. News Monitor tidak dijalankan." };
  }
}
