export type NewsSource = { id: string; name: string; url: string; category: string; active: boolean };
export type NewsConfig = { version: 1; revision: string; enabled: boolean; telegram: boolean; ai: boolean; executionMode: "local" | "github"; intervalMinutes: number; maxArticles: number; maxAgeHours: number; publishedAfter: string; categories: string[]; keywords: string[]; sources: NewsSource[] };
export const newsDefaults: NewsConfig = {
  version: 1, revision: "initial", enabled: false, telegram: false, ai: false, executionMode: "github",
  intervalMinutes: 30, maxArticles: 5, maxAgeHours: 24, publishedAfter: "", categories: [], keywords: [],
  sources: [
    { id: "google", name: "Google News Indonesia", url: "https://news.google.com/rss?hl=id&gl=ID&ceid=ID:id", category: "umum", active: true },
    { id: "antara", name: "ANTARA", url: "https://www.antaranews.com/rss/terkini.xml", category: "umum", active: true },
    { id: "cna", name: "CNA Indonesia", url: "https://www.cna.id/api/v1/rss-outbound-feed?_format=xml", category: "umum", active: true },
  ],
};
// Deliberate publisher allowlist: new hosts require a reviewed code change.
export function feedURL(value: string): URL {
  const url = new URL(value);
  const valid = url.hostname === "news.google.com" ? /^\/rss(?:\/|$)/.test(url.pathname)
    : url.hostname === "www.antaranews.com" ? /^\/rss\/[a-z0-9-]+\.xml$/.test(url.pathname)
    : url.hostname === "www.cna.id" && url.pathname === "/api/v1/rss-outbound-feed";
  if (!valid || url.protocol !== "https:" || url.port || url.username || url.password || url.hash || value.length > 500) throw new Error("URL RSS tidak diizinkan.");
  return url;
}
export function validateNewsConfig(input: unknown): NewsConfig {
  const c = input && typeof input === "object" ? { ...input } as NewsConfig : input as NewsConfig;
  if (c && Array.isArray(c.categories) && c.categories.every(v => typeof v === "string")) c.categories = c.categories.map(v => v.trim()).filter(Boolean);
  if (c && Array.isArray(c.keywords) && c.keywords.every(v => typeof v === "string")) c.keywords = c.keywords.map(v => v.trim()).filter(Boolean);
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 20 && v.every(s => typeof s === "string" && s.length > 0 && s.length <= 80);
  if (!c || c.version !== 1 || typeof c.revision !== "string" || c.revision.length > 80
    || [c.enabled, c.telegram, c.ai].some(v => typeof v !== "boolean")
    || !["local", "github"].includes(c.executionMode === undefined ? "github" : c.executionMode)
    || ![1,5,15,30,60].includes(c.intervalMinutes) || (c.executionMode !== "local" && c.intervalMinutes < 30)
    || !Number.isInteger(c.maxArticles) || c.maxArticles < 1 || c.maxArticles > 10
    || !Number.isInteger(c.maxAgeHours) || c.maxAgeHours < 1 || c.maxAgeHours > 168
    || typeof c.publishedAfter !== "string" || (c.publishedAfter !== "" && !Number.isFinite(Date.parse(c.publishedAfter)))
    || !strings(c.categories) || !strings(c.keywords) || !Array.isArray(c.sources) || c.sources.length > 15) throw new Error("Konfigurasi berita tidak valid.");
  const ids = new Set<string>();
  for (const s of c.sources) {
    if (!s || !/^[\w-]{1,50}$/.test(s.id) || ids.has(s.id) || typeof s.name !== "string" || !s.name.trim() || s.name.length > 80
      || typeof s.category !== "string" || s.category.length > 80 || typeof s.active !== "boolean" || typeof s.url !== "string") throw new Error("Sumber RSS tidak valid.");
    feedURL(s.url); ids.add(s.id);
    if (c.executionMode === "local" && c.intervalMinutes === 1 && s.active && new URL(s.url).hostname !== "news.google.com") throw new Error("Interval 1 menit hanya tersedia untuk sumber Google News; gunakan minimal 5 menit untuk sumber lain.");
  }
  // Explicit projection prevents unknown fields (including credentials) entering Variables.
  return { version: 1, revision: c.revision, enabled: c.enabled, telegram: c.telegram, ai: c.ai, executionMode: c.executionMode ?? "github", intervalMinutes: c.intervalMinutes, maxArticles: c.maxArticles, maxAgeHours: c.maxAgeHours, publishedAfter: c.publishedAfter, categories: c.categories, keywords: c.keywords, sources: c.sources.map(({id,name,url,category,active}) => ({id,name,url,category,active})) };
}
