import { timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { newsDashboard, tickLocalNews } from "./news-store";
import { join } from "node:path";
import { GitHubClient } from "./github";
import type { Config } from "./config";
import { redact } from "./secrets";

type Card = { text: string; buttons?: { text: string; data: string }[] };
export type DashboardBridge = {
  research(): unknown;
  researchModels(): Promise<unknown>;
  researchDiscover(input: unknown): Promise<unknown>;
  researchAction(input: any): Promise<unknown>;
  content(): unknown;
  contentModels(): Promise<unknown>;
  contentAction(input: any): Promise<unknown>;
  images(): unknown;
  imageModels(): Promise<unknown>;
  imageVisionModels(): Promise<unknown>;
  testImageVision(model: string): Promise<unknown>;
  analyzeImageTemplate(input: any): Promise<unknown>;
  imageModelReferenceSupport(model: string): Promise<unknown>;
  imageAction(input: any): Promise<unknown>;
  imageFile(id: string, version: number): Promise<{ bytes: Uint8Array; mimeType: string; filename: string }>;
  imageTemplateFile(id: string, assetId: string): Promise<{ bytes: Uint8Array; mimeType: string; filename: string }>;
  uploadImageTemplateFile(id: string, bytes: Uint8Array, mimeType: string, filename: string): Promise<unknown>;
  overview(): Promise<unknown>;
  command(name: string, value?: string): Promise<Card[]>;
  callback(data: string): Promise<Card[]>;
  revision(text: string): Promise<Card[]>;
  telegramSettings(): unknown;
  saveTelegramSettings(input: unknown): Promise<unknown>;
  scheduleTicket(input: { repository: string; issue: number; mode: "run_now" | "scheduled" | "backlog"; at?: string }): Promise<void>;
  checkTicketSchedule(repository: string, issue: number): Promise<void>;
  sendCode(code: string): Promise<void>;
};
type Session = { csrf: string; expires: number };
type TicketInput = { repository: string; number?: number; title: string; body: string; priority: string; ready: boolean; mode: "run_now" | "scheduled" | "backlog"; at?: string };
const sessionHours = 12 * 60 * 60_000;
const allowedPriority = new Set(["urgent", "high", "medium", "low", "none"]);

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function error(message: string, status = 400): Response {
  return json({ error: message }, status);
}

function cookie(request: Request, key: string): string {
  return request.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${key}=`))?.slice(key.length + 1) ?? "";
}

function equal(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function body(request: Request, maxSize = 16_384): Promise<any> {
  if (Number(request.headers.get("content-length") ?? 0) > maxSize) throw new Error("Permintaan terlalu besar.");
  const raw = await request.text();
  if (raw.length > maxSize) throw new Error("Permintaan terlalu besar.");
  try { return JSON.parse(raw); }
  catch { throw new Error("Format JSON tidak valid."); }
}

function ticket(data: any): TicketInput {
  if (!data || typeof data !== "object") throw new Error("Data tiket tidak valid.");
  const repository = data.repository;
  const title = data.title;
  const description = data.body;
  const priority = data.priority;
  const number = data.number === undefined ? undefined : Number(data.number);
  const mode = data.mode ?? "run_now";
  if (typeof repository !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(repository)
    || typeof title !== "string" || !title.trim() || title.length > 256
    || typeof description !== "string" || description.length > 20_000
    || typeof priority !== "string" || !allowedPriority.has(priority)
    || typeof data.ready !== "boolean"
    || !["run_now", "scheduled", "backlog"].includes(mode)
    || (mode === "scheduled" && (typeof data.at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(data.at) || !Number.isFinite(Date.parse(data.at)) || Date.parse(data.at) <= Date.now()))
    || (number !== undefined && (!Number.isSafeInteger(number) || number <= 0))) {
    throw new Error("Isi tiket tidak valid. Periksa judul, deskripsi, prioritas, dan Repository.");
  }
  return { repository, number, title: title.trim(), body: description, priority, ready: data.ready, mode, ...(mode === "scheduled" ? { at: data.at } : {}) };
}

export function startDashboard(config: Config, bridge: DashboardBridge): { stop(): void; port: number } {
  const sessions = new Map<string, Session>();
  const approvals = new Map<string, { session: string; expires: number; action: string; payload: TicketInput }>();
  let login: { code: string; expires: number; attempts: number } | undefined;
  let nextCodeAt = 0;
  const port = Number(process.env.DASHBOARD_PORT ?? "17834");
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error("DASHBOARD_PORT tidak valid.");
  const publicHost = process.env.DASHBOARD_PUBLIC_HOST?.trim().toLowerCase() ?? "";
  if (publicHost && !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(publicHost)) throw new Error("DASHBOARD_PUBLIC_HOST tidak valid.");
  const client = new GitHubClient(config);

  async function issueWrite(action: string, input: TicketInput): Promise<unknown> {
    if (!config.repos.some((name) => name.toLowerCase() === input.repository.toLowerCase())) throw new Error("Repository tidak ada dalam daftar izin.");
    const repository = (await client.projects()).find((item) => item.full_name.toLowerCase() === input.repository.toLowerCase());
    if (!repository) throw new Error("Repository tidak tersedia.");
    const token = process.env.GITHUB_WRITE_TOKEN?.trim();
    if (!token) throw new Error("Token tulis GitHub belum dikonfigurasi.");
    let labels: string[] = [];
    if (action === "edit") {
      if (!input.number) throw new Error("Nomor tiket tidak valid.");
      await bridge.checkTicketSchedule(input.repository, input.number);
      const existing = await client.issue(repository, input.number);
      if (existing.pull_request || existing.state !== "open") throw new Error("Hanya issue terbuka yang dapat diedit.");
      labels = existing.labels.map((label) => typeof label === "string" ? label : label.name ?? "").filter((name) =>
        name !== config.readyLabel && !/^priority:(urgent|high|medium|low|none)$/i.test(name));
    }
    if (input.priority !== "none") labels.push(`priority:${input.priority}`);
    if (input.ready) labels.push(config.readyLabel);
    const path = input.number ? `issues/${input.number}` : "issues";
    const response = await fetch(`https://api.github.com/repos/${input.repository}/${path}`, {
      method: action === "edit" ? "PATCH" : "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "X-GitHub-Api-Version": "2026-03-10", "User-Agent": "ai-orchestrator-dashboard" },
      body: JSON.stringify({ title: input.title, body: input.body, labels }),
      redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub menolak perubahan tiket (HTTP ${response.status}).`);
    const result = await response.json() as { number: number; html_url: string };
    await bridge.scheduleTicket({ repository: input.repository, issue: result.number, mode: input.mode, at: input.at });
    return { message: `Issue #${result.number} disimpan.`, url: result.html_url };
  }

  const server = Bun.serve({
    hostname: "127.0.0.1", port,
    async fetch(request) {
      const url = new URL(request.url);
      const host = (request.headers.get("host") ?? "").toLowerCase();
      const publicRequest = Boolean(publicHost) && host === publicHost;
      if (!publicRequest && host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return error("Host tidak diizinkan.", 403);
      const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'", ...(publicRequest ? { "Strict-Transport-Security": "max-age=31536000" } : {}) };
      try {
        if (url.pathname.startsWith("/assets/")) {
          const name = url.pathname.slice("/assets/".length);
          if (!/^[\w.-]+$/.test(name)) return error("Aset tidak ditemukan.", 404);
          const filePath = join(import.meta.dir, "..", "dist", "assets", name);
          try {
            if (!(await stat(filePath)).isFile()) return error("Aset tidak ditemukan.", 404);
            const contentType = name.endsWith(".css") ? "text/css; charset=utf-8" : name.endsWith(".svg") ? "image/svg+xml" : "text/javascript; charset=utf-8";
            return new Response(await readFile(filePath), { headers: { ...headers, "Content-Type": contentType } });
          } catch { return error("Aset tidak ditemukan.", 404); }
        }
        if (url.pathname === "/app.css" || url.pathname === "/app.js") {
          const file = url.pathname === "/app.css" ? "dashboard.css" : "dashboard.js";
          return new Response(await readFile(join(import.meta.dir, file)), { headers: { ...headers, "Content-Type": file.endsWith("css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8" } });
        }
        const reactRoutes = new Set(["/", "/projects", "/tickets", "/research/ideas", "/research/queue", "/research/results", "/research/approved", "/content/create", "/content/queue", "/content/results", "/content/approved", "/images/create", "/images/queue", "/images/results", "/images/approved", "/images/templates", "/ai", "/git", "/logs", "/settings/telegram"]);
        if ((reactRoutes.has(url.pathname) || url.pathname === "/news") && request.method === "GET") {
          return new Response(await readFile(join(import.meta.dir, "..", "dist", "index.html")), { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
        }
        if (url.pathname === "/legacy" && request.method === "GET") return new Response(await readFile(join(import.meta.dir, "dashboard.html")), { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
        if ((url.pathname === "/migration" || url.pathname.startsWith("/migration/")) && request.method === "GET") {
          return new Response(await readFile(join(import.meta.dir, "..", "dist", "index.html")), { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
        }
        if (!url.pathname.startsWith("/api/")) return error("Halaman tidak ditemukan.", 404);
        if (request.method === "POST") {
          const origin = request.headers.get("origin");
          if (origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}` && (!publicRequest || origin !== `https://${publicHost}`)) return error("Asal permintaan tidak diizinkan.", 403);
          const contentType = request.headers.get("content-type")?.split(";")[0];
          const isImageUpload = ["/api/image-generator/templates/file", "/api/image-generator/templates/analyze"].includes(url.pathname) && contentType === "multipart/form-data";
          if (contentType !== "application/json" && !isImageUpload) return error("Format permintaan tidak valid.", 415);
        }
        if (url.pathname === "/api/code" && request.method === "POST") {
          if (Date.now() < nextCodeAt) return error("Tunggu sebelum meminta kode baru.", 429);
          const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100_000_000).padStart(8, "0");
          login = { code, expires: Date.now() + 5 * 60_000, attempts: 0 };
          nextCodeAt = Date.now() + 60_000;
          await bridge.sendCode(code);
          return json({ message: "Kode masuk dikirim ke Telegram administrator." });
        }
        if (url.pathname === "/api/login" && request.method === "POST") {
          const input = await body(request);
          if (!login || login.expires < Date.now() || login.attempts++ >= 5 || typeof input?.code !== "string" || !equal(input.code, login.code)) return error("Kode salah atau kedaluwarsa.", 401);
          login = undefined;
          const id = crypto.randomUUID() + crypto.randomUUID();
          const csrf = crypto.randomUUID();
          sessions.set(id, { csrf, expires: Date.now() + sessionHours });
          return new Response(JSON.stringify({ csrf }), { headers: { ...headers, "Content-Type": "application/json", "Set-Cookie": `mage_session=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${publicRequest ? "; Secure" : ""}` } });
        }
        const id = cookie(request, "mage_session");
        const session = sessions.get(id);
        if (!session || session.expires < Date.now()) { sessions.delete(id); return error("Sesi berakhir. Masuk kembali.", 401); }
        if (request.method === "POST" && !equal(request.headers.get("x-csrf-token") ?? "", session.csrf)) return error("Token CSRF tidak valid.", 403);
        if (url.pathname === "/api/me" && request.method === "GET") return json({ csrf: session.csrf });
        if (url.pathname === "/api/logout" && request.method === "POST") {
          sessions.delete(id);
          return new Response(JSON.stringify({ ok: true }), { headers: { ...headers, "Content-Type": "application/json", "Set-Cookie": `mage_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${publicRequest ? "; Secure" : ""}` } });
        }
        if (url.pathname === "/api/news-monitor" && request.method === "GET") return json(await newsDashboard());
        if (url.pathname === "/api/news-monitor" && request.method === "POST") return json(await newsDashboard(await body(request, 16384)));
        if (url.pathname === "/api/overview" && request.method === "GET") return json(await bridge.overview());
        if (url.pathname === "/api/content-research" && request.method === "GET") return json(bridge.research());
        if (url.pathname === "/api/content-research/models" && request.method === "GET") return json(await bridge.researchModels());
        if (url.pathname === "/api/content-research/discover" && request.method === "POST") {
          const input = await body(request, 32_768);
          return json(await bridge.researchDiscover(input));
        }
        if (url.pathname === "/api/content-research" && request.method === "POST") {
          const input = await body(request, 32_768);
          if (!input || typeof input !== "object" || !["create", "edit", "delete", "backlog", "schedule", "cancel", "review", "run_now", "settings"].includes(input.action)
            || (!["create", "settings"].includes(input.action) && (typeof input.id !== "string" || !/^[0-9a-f-]{36}$/i.test(input.id)))
            || (["create", "edit"].includes(input.action) && (!input.idea || typeof input.idea !== "object" || Array.isArray(input.idea)))
            || (input.action === "schedule" && typeof input.scheduledAt !== "string")
            || (input.action === "settings" && (typeof input.enabled !== "boolean" || typeof input.timeZone !== "string"))
            || (input.action === "review" && (!Number.isSafeInteger(input.number) || input.number < 1 || !["approved", "rejected", "revision_requested"].includes(input.decision)
              || (input.decision === "revision_requested" && typeof input.revisionRequest !== "string")))) return error("Permintaan riset tidak valid.");
          await bridge.researchAction(input);
          return json({ message: "Perubahan riset disimpan." });
        }
        if (url.pathname === "/api/content-generator" && request.method === "GET") return json(bridge.content());
        if (url.pathname === "/api/content-generator/models" && request.method === "GET") return json(await bridge.contentModels());
        if (url.pathname === "/api/content-generator" && request.method === "POST") {
          const input = await body(request, 32_768);
          if (!input || typeof input !== "object" || !["create", "backlog", "schedule", "cancel", "run_now", "review", "revise", "settings"].includes(input.action)
            || (["create", "settings"].includes(input.action) === false && (typeof input.id !== "string" || !/^[0-9a-f-]{36}$/i.test(input.id)))
            || (input.action === "create" && (typeof input.researchId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.researchId) || !Number.isSafeInteger(input.researchVersion) || !input.content || typeof input.content !== "object" || Array.isArray(input.content) || !["run_now", "scheduled", "backlog"].includes(input.mode) || (input.mode === "scheduled" && typeof input.scheduledAt !== "string")))
            || (input.action === "schedule" && typeof input.scheduledAt !== "string")
            || (input.action === "settings" && (typeof input.enabled !== "boolean" || typeof input.timeZone !== "string"))
            || (input.action === "review" && (!Number.isSafeInteger(input.number) || input.number < 1 || !["approved", "rejected", "revision_requested"].includes(input.decision) || (input.decision === "revision_requested" && typeof input.revisionRequest !== "string")))) return error("Permintaan produksi konten tidak valid.");
          await bridge.contentAction(input);
          return json({ message: "Perubahan produksi konten disimpan." });
        }
        const imageFile = /^\/api\/image-generator\/file\/([0-9a-f-]{36})\/([1-9]\d*)$/i.exec(url.pathname);
        if (imageFile && request.method === "GET") {
          const file = await bridge.imageFile(imageFile[1], Number(imageFile[2]));
          const disposition = url.searchParams.get("download") === "1" ? "attachment" : "inline";
          const bodyBytes = new Uint8Array(file.bytes.byteLength); bodyBytes.set(file.bytes);
          return new Response(bodyBytes.buffer as ArrayBuffer, { headers: { ...headers, "Content-Type": file.mimeType, "Content-Disposition": `${disposition}; filename=\"${file.filename}\"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" } });
        }
        const templateFile = /^\/api\/image-generator\/templates\/file\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/i.exec(url.pathname);
        if (templateFile && request.method === "GET") {
          const file = await bridge.imageTemplateFile(templateFile[1], templateFile[2]);
          const bodyBytes = new Uint8Array(file.bytes.byteLength); bodyBytes.set(file.bytes);
          return new Response(bodyBytes.buffer as ArrayBuffer, { headers: { ...headers, "Content-Type": file.mimeType, "Content-Disposition": `inline; filename="${file.filename.replace(/[\"\\\r\n]/g, "_")}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" } });
        }
        if (url.pathname === "/api/image-generator" && request.method === "GET") return json(bridge.images());
        if (url.pathname === "/api/image-generator/models" && request.method === "GET") return json(await bridge.imageModels());
        if (url.pathname === "/api/image-generator/vision-models" && request.method === "GET") return json(await bridge.imageVisionModels());
        if (url.pathname === "/api/image-generator/test-vision" && request.method === "POST") {
          const input = await body(request, 2048);
          if (typeof input?.model !== "string" || !input.model || input.model.length > 256 || /[\u0000-\u001f]/.test(input.model)) return error("Model vision tidak valid.");
          return json(await bridge.testImageVision(input.model));
        }
        if (url.pathname === "/api/image-generator/model-reference" && request.method === "GET") {
          const model = url.searchParams.get("model") ?? "";
          if (!model || model.length > 256 || /[\u0000-\u001f]/.test(model)) return error("Model gambar tidak valid.");
          return json(await bridge.imageModelReferenceSupport(model));
        }
        if (url.pathname === "/api/image-generator/templates/file" && request.method === "POST") {
          const length = Number(request.headers.get("content-length") ?? 0);
          if (!length || length > 11 * 1024 * 1024) return error("Ukuran unggahan gambar melebihi batas 10 MB.", 413);
          const form = await request.formData(), id = form.get("id"), file = form.get("file");
          if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id) || !(file instanceof File) || file.size > 10 * 1024 * 1024) return error("Data unggahan Master Referensi tidak valid.");
          await bridge.uploadImageTemplateFile(id, new Uint8Array(await file.arrayBuffer()), file.type, file.name);
          return json({ message: "Gambar referensi disimpan secara privat." });
        }
        if (url.pathname === "/api/image-generator/templates/analyze" && request.method === "POST") {
          const length = Number(request.headers.get("content-length") ?? 0);
          if (!length || length > 51 * 1024 * 1024) return error("Ukuran total gambar analisis melebihi batas.", 413);
          const form = await request.formData(), model = form.get("model"), templateId = form.get("templateId"), idsRaw = form.get("referenceImageIds");
          let referenceImageIds: unknown;
          try { referenceImageIds = typeof idsRaw === "string" ? JSON.parse(idsRaw) : null; } catch { referenceImageIds = null; }
          const files = form.getAll("files");
          if (typeof model !== "string" || !model || model.length > 256 || /[\u0000-\u001f]/.test(model)
            || (templateId !== null && (typeof templateId !== "string" || !/^[0-9a-f-]{36}$/i.test(templateId)))
            || !Array.isArray(referenceImageIds) || referenceImageIds.length > 5 || !referenceImageIds.every((id) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id))
            || files.length > 5 || !files.every((file) => file instanceof File && file.size <= 10 * 1024 * 1024)
            || referenceImageIds.length + files.length < 1 || referenceImageIds.length + files.length > 5) return error("Data analisis Master Referensi tidak valid.");
          const uploads = await Promise.all((files as File[]).map(async (file) => ({ bytes: new Uint8Array(await file.arrayBuffer()), mimeType: file.type, name: file.name })));
          return json(await bridge.analyzeImageTemplate({ model, ...(typeof templateId === "string" ? { templateId } : {}), referenceImageIds, uploads }));
        }
        if (url.pathname === "/api/image-generator" && request.method === "POST") {
          const input = await body(request, 32_768);
          if (!input || typeof input !== "object" || !["create", "backlog", "schedule", "cancel", "run_now", "retry_failed", "review", "regenerate", "settings", "template_save", "template_delete"].includes(input.action)
            || (["create", "settings", "template_save"].includes(input.action) === false && (typeof input.id !== "string" || !/^[0-9a-f-]{36}$/i.test(input.id)))
            || (input.action === "create" && (typeof input.contentJobId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.contentJobId) || !Number.isSafeInteger(input.contentVersion) || !input.image || typeof input.image !== "object" || Array.isArray(input.image) || !["run_now", "scheduled", "backlog"].includes(input.mode) || (input.mode === "scheduled" && typeof input.scheduledAt !== "string")))
            || (input.action === "schedule" && typeof input.scheduledAt !== "string")
            || (input.action === "settings" && (typeof input.enabled !== "boolean" || typeof input.timeZone !== "string"))
            || (input.action === "template_save" && (!input.template || typeof input.template !== "object" || Array.isArray(input.template)))
            || (input.action === "review" && (!Number.isSafeInteger(input.number) || input.number < 1 || !["approved", "rejected", "revision_requested"].includes(input.decision) || (input.decision === "revision_requested" && typeof input.revisionRequest !== "string")))
            || (input.action === "regenerate" && input.number !== undefined && (!Number.isSafeInteger(input.number) || input.number < 1))
            || (input.action === "regenerate" && input.imageIndex !== undefined && (!Number.isSafeInteger(input.imageIndex) || input.imageIndex < 1 || input.imageIndex > 10))) return error("Permintaan produksi gambar tidak valid.");
          const result = await bridge.imageAction(input);
          return json({ message: "Perubahan produksi gambar disimpan.", result });
        }
        if (url.pathname === "/api/telegram-settings" && request.method === "GET") return json(bridge.telegramSettings());
        if (url.pathname === "/api/telegram-settings" && request.method === "POST") return json({ settings: await bridge.saveTelegramSettings(await body(request)), message: "Pengaturan Telegram disimpan dan langsung diterapkan." });
        if (url.pathname === "/api/command" && request.method === "POST") {
          const input = await body(request);
          if (typeof input?.name !== "string" || !["status", "projects", "tasks", "ready", "queue", "next", "ai", "models", "model", "execute", "run", "pause", "resume", "stop", "logs", "result", "git", "diff", "commit", "push", "pr", "close"].includes(input.name)) return error("Perintah tidak valid.");
          if (input.value !== undefined && (typeof input.value !== "string" || input.value.length > 256)) return error("Nilai tidak valid.");
          return json({ cards: await bridge.command(input.name, input.value) });
        }
        if (url.pathname === "/api/callback" && request.method === "POST") {
          const input = await body(request);
          if (typeof input?.data !== "string" || input.data.length > 256 || !/^(ai|git|auto):[a-z_]+(:[a-zA-Z0-9_-]+)*$/.test(input.data)) return error("Pilihan tidak valid.");
          return json({ cards: await bridge.callback(input.data) });
        }
        if (url.pathname === "/api/revision" && request.method === "POST") {
          const input = await body(request);
          if (typeof input?.text !== "string" || !input.text.trim() || input.text.length > 1200) return error("Instruksi revisi tidak valid.");
          return json({ cards: await bridge.revision(input.text) });
        }
        if (url.pathname === "/api/ticket" && request.method === "POST") {
          const input = await body(request);
          const action = input?.action;
          if (action !== "create" && action !== "edit") return error("Aksi tiket tidak valid.");
          const payload = ticket(input?.ticket);
          if ((action === "edit") !== Boolean(payload.number)) return error("Nomor tiket tidak valid.");
          const nonce = crypto.randomUUID();
          approvals.set(nonce, { session: id, expires: Date.now() + 5 * 60_000, action, payload });
          return json({ confirmation: nonce, message: `Konfirmasi ${action === "create" ? "pembuatan" : "perubahan"} Issue di ${payload.repository}.` });
        }
        if (url.pathname === "/api/ticket/confirm" && request.method === "POST") {
          const input = await body(request);
          const approval = approvals.get(input?.confirmation);
          if (!approval || approval.session !== id || approval.expires < Date.now()) return error("Konfirmasi kedaluwarsa.");
          approvals.delete(input.confirmation);
          return json(await issueWrite(approval.action, approval.payload));
        }
        if (url.pathname === "/api/ticket/schedule" && request.method === "POST") {
          const input = await body(request);
          if (typeof input?.repository !== "string" || !config.repos.some((name) => name.toLowerCase() === input.repository.toLowerCase())
            || !Number.isSafeInteger(input?.issue) || input.issue <= 0 || !["run_now", "scheduled", "backlog"].includes(input?.mode)
            || (input.mode === "scheduled" && (typeof input.at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(input.at) || !Number.isFinite(Date.parse(input.at)) || Date.parse(input.at) <= Date.now()))) return error("Jadwal tiket tidak valid.");
          await bridge.scheduleTicket(input);
          return json({ message: input.mode === "backlog" ? "Jadwal dibatalkan; tiket masuk Backlog." : "Jadwal tiket disimpan." });
        }
        return error("Halaman tidak ditemukan.", 404);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "Permintaan gagal.";
        return error(redact(/\b(tidak|gagal|periksa|salah|kedaluwarsa|diizinkan|tersedia|terlalu|memerlukan|menunggu|dapat|belum)\b/i.test(message) ? message : "Permintaan gagal. Periksa konfigurasi dan coba lagi."), 400);
      }
    },
  });
  console.log(`[OK] Dashboard listening on 127.0.0.1:${port}`);
  const newsTimer = setInterval(() => { void tickLocalNews(); }, 15000);
  void tickLocalNews();
  return { port, stop: () => { clearInterval(newsTimer); server.stop(); } };
}
