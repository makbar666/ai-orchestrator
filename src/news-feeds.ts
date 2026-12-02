import { request } from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { createHash } from "node:crypto";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { feedURL, type NewsConfig, type NewsSource } from "./news-config";
import type { Article } from "./news-store";

function publicIPv4(ip: string): boolean {
  if (isIP(ip) !== 4) return false;
  const [a,b] = ip.split(".").map(Number);
  return a !== 0 && a !== 10 && a !== 127 && a < 224 && !(a === 169 && b === 254)
    && !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && [0,168].includes(b))
    && !(a === 100 && b >= 64 && b <= 127) && !(a === 198 && [18,19,51].includes(b)) && !(a === 203 && b === 0);
}
export async function fetchFeed(value: string): Promise<string> {
  const url = feedURL(value);
  const records = await lookup(url.hostname, { all: true, family: 4 });
  if (!records.length || records.some(r => !publicIPv4(r.address))) throw new Error("Alamat RSS tidak diizinkan.");
  // Pin the validated DNS answer to the TLS request; redirects are never followed.
  return new Promise((resolve, reject) => {
    const req = request(url, { method: "GET", headers: { Accept: "application/rss+xml, application/xml, text/xml", "User-Agent": "MageTask-NewsMonitor/1.0" },
      lookup: ((_host: string, options: { all?: boolean }, callback: Function) => options.all ? callback(null, [records[0]]) : callback(null, records[0].address, 4)) as any,
    }, res => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error("Feed RSS tidak tersedia.")); return; }
      const chunks: Buffer[] = []; let size = 0;
      res.on("data", (chunk: Buffer) => { size += chunk.length; if (size > 2_000_000) req.destroy(new Error("Feed RSS terlalu besar.")); else chunks.push(chunk); });
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      res.on("error", reject);
    });
    const timer = setTimeout(() => req.destroy(new Error("Waktu RSS habis.")), 15000);
    req.on("close", () => clearTimeout(timer)); req.on("error", reject); req.end();
  });
}
export function plain(value: unknown, max: number): string {
  const s = typeof value === "object" && value ? (value as any)["#text"] : value;
  return String(s ?? "").replace(/&(?:nbsp|amp|lt|gt|quot|apos);/g, x => ({"&nbsp;":" ","&amp;":"&","&lt;":"<","&gt;":">","&quot;":"\"","&apos;":"'"}[x]!)).replace(/<[^>]*>/g, " ").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim().slice(0,max);
}
export function articleURL(value: unknown): string {
  const url = new URL(String(value));
  if (!["https:","http:"].includes(url.protocol) || url.username || url.password || url.port || !url.hostname.includes(".") || isIP(url.hostname) || url.hostname.endsWith(".local") || url.href.length > 1000) throw new Error("Tautan berita tidak valid.");
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort(); return url.href;
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export function parseFeed(xml: string, source: NewsSource, config: NewsConfig, now = Date.now()): Article[] {
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(xml) || xml.includes("\u0000") || XMLValidator.validate(xml) !== true) throw new Error("XML RSS tidak aman atau tidak valid.");
  const parsed = new XMLParser({ ignoreAttributes: true, processEntities: false, parseTagValue: false, trimValues: true }).parse(xml);
  const items = parsed?.rss?.channel?.item;
  if (!parsed?.rss?.channel) throw new Error("Format RSS tidak valid.");
  const results: Article[] = [];
  for (const item of (Array.isArray(items) ? items : items ? [items] : []).slice(0,300)) {
    const title = plain(item.title,200), description = plain(item.description,350), timestamp = Date.parse(item.pubDate);
    if (!title || !Number.isFinite(timestamp) || timestamp > now || timestamp < now - config.maxAgeHours * 3600000 || (config.publishedAfter && timestamp < Date.parse(config.publishedAfter))) continue;
    const categories = [source.category, ...(Array.isArray(item.category) ? item.category : [item.category])].map(c => plain(c,80).toLowerCase());
    if (config.categories.length && !config.categories.some(c => categories.includes(c.toLowerCase()))) continue;
    if (config.keywords.length && !config.keywords.some(k => `${title} ${description}`.toLowerCase().includes(k.toLowerCase()))) continue;
    try {
      const url = articleURL(item.link), guid = plain(item.guid,1000);
      const keys = [hash(`url:${url}`), hash(`title:${title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()}`)];
      if (guid) keys.push(hash(`guid:${guid}`));
      results.push({ title, description, source: source.name, published: new Date(timestamp).toISOString(), url, keys });
    } catch { /* Ignore malformed article links; never request article pages. */ }
  }
  return results;
}
export function digest(articles: Article[]): { text: string; articles: Article[] } {
  let text = "Pantauan Berita\n"; const selected: Article[] = [];
  for (const a of articles) {
    const line = `\n${a.title}\n${a.description ? a.description + "\n" : ""}${a.source} · ${new Date(a.published).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"})} WIB\n${a.url}\n`;
    if (text.length + line.length > 3900) break;
    text += line; selected.push(a);
  }
  return { text, articles: selected };
}
