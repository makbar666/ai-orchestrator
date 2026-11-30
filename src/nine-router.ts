import type { AIConfig } from "./config";

type ImageUsage = { promptTokens: number | null; completionTokens: number | null; totalTokens: number | null };

function imageUsage(response: Response): ImageUsage | null {
  const read = (name: string) => { const raw = response.headers.get(name); if (raw === null || !/^\d+$/.test(raw)) return null; const value = Number(raw); return Number.isSafeInteger(value) ? value : null; };
  const promptTokens = read("x-usage-prompt-tokens"), completionTokens = read("x-usage-completion-tokens"), totalTokens = read("x-usage-total-tokens");
  return promptTokens === null && completionTokens === null && totalTokens === null ? null : { promptTokens, completionTokens, totalTokens };
}

export class NineRouterClient {
  constructor(private config: AIConfig) {}

  private async request(path: string, body?: unknown, signal?: AbortSignal, timeoutMs = 30_000): Promise<Response> {
    try {
      return await fetch(`${this.config.baseUrl}/${path}`, {
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${this.config.apiKey}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      });
    } catch { throw new Error("9Router request failed, was stopped, or timed out. Check gateway URL and connectivity."); }
  }

  private check(response: Response) {
    if (response.ok) return;
    const hint = response.status === 401 || response.status === 403 ? "Check API key and model permissions."
      : response.status === 404 ? "Endpoint or selected model unavailable."
      : response.status === 429 ? "Gateway rate limit reached." : "Check gateway API compatibility and availability.";
    throw new Error(`9Router HTTP ${response.status}. ${hint}`);
  }

  async models(signal?: AbortSignal): Promise<{ ids: string[]; discovered: boolean }> {
    const response = await this.request("models", undefined, signal);
    if ([404, 405, 501].includes(response.status)) {
      return { ids: this.config.defaultModel ? [this.config.defaultModel] : [], discovered: false };
    }
    this.check(response);
    let body: any;
    try { body = await response.json(); } catch { throw new Error("9Router models response is not JSON."); }
    if (!Array.isArray(body?.data)) throw new Error("9Router models response is not OpenAI-compatible (expected data array).");
    const ids: string[] = [...new Set<string>(body.data.map((item: any) => item?.id).filter((id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length < 256 && !/[\u0000-\u001f]/.test(id)))];
    return { ids: ids.sort(), discovered: true };
  }

  async imageModels(signal?: AbortSignal): Promise<{ ids: string[]; discovered: boolean }> {
    const response = await this.request("models/image", undefined, signal);
    if ([404, 405, 501].includes(response.status)) return { ids: [], discovered: false };
    this.check(response);
    let body: any;
    try { body = await response.json(); } catch { throw new Error("Daftar Model gambar 9Router bukan JSON yang valid."); }
    if (!Array.isArray(body?.data)) throw new Error("Respons Model gambar 9Router tidak valid.");
    const ids: string[] = [...new Set<string>(body.data.map((item: any) => item?.id).filter((id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length < 256 && !/[\u0000-\u001f]/.test(id)))];
    return { ids: ids.sort(), discovered: true };
  }

  async imageModelInfo(model: string, signal?: AbortSignal): Promise<{ referenceImages: boolean; provider: string | null }> {
    const response = await this.request(`models/info?id=${encodeURIComponent(model)}`, undefined, signal);
    if ([404, 405, 501].includes(response.status)) return { referenceImages: false, provider: null };
    this.check(response);
    let body: any;
    try { body = await response.json(); } catch { throw new Error("Metadata Model gambar 9Router bukan JSON yang valid."); }
    const candidates = [body?.data, body?.model, body?.info, body].filter((item) => item && typeof item === "object");
    let provider: string | null = null;
    let referenceImages = false;
    for (const item of candidates) {
      provider ??= typeof item.provider === "string" ? item.provider.toLowerCase() : null;
      const capabilities = item.capabilities ?? item.params ?? item.parameters ?? {};
      if (Array.isArray(capabilities)) referenceImages ||= capabilities.some((item) => ["reference_images", "image_reference", "image_input", "image_edit", "edit", "image"].includes(String(item).toLowerCase()));
      else if (capabilities && typeof capabilities === "object") referenceImages ||= ["reference_images", "image_reference", "image_input", "image_edit", "supports_reference_images", "supports_image_input", "edit", "image"].some((key) => capabilities[key] === true || capabilities[key] === "supported");
    }
    return { referenceImages, provider };
  }

  async generateImage(model: string, prompt: string, size: string, signal?: AbortSignal): Promise<{ bytes: Uint8Array; mimeType: "image/png" | "image/jpeg" | "image/webp"; usage: ImageUsage | null }> {
    const response = await this.request("images/generations?response_format=binary", { model, prompt, size, n: 1 }, signal, 180_000);
    this.check(response);
    const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp") throw new Error("9Router harus mengembalikan file gambar PNG, JPEG, atau WebP.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error("Ukuran gambar 9Router kosong atau melebihi batas 20 MB.");
    const signature = mime === "image/png" ? bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      : mime === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    if (!signature) throw new Error("Data gambar 9Router tidak sesuai dengan tipe file.");
    return { bytes, mimeType: mime, usage: imageUsage(response) };
  }

  async generateImageWithReferences(model: string, prompt: string, size: string, references: string[], provider: string, signal?: AbortSignal): Promise<{ bytes: Uint8Array; mimeType: "image/png" | "image/jpeg" | "image/webp"; usage: ImageUsage | null }> {
    const images = provider === "codex" ? { images: references } : { image: references };
    const response = await this.request("images/generations?response_format=binary", { model, prompt, size, n: 1, ...images }, signal, 180_000);
    this.check(response);
    const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp") throw new Error("9Router harus mengembalikan file gambar PNG, JPEG, atau WebP.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error("Ukuran gambar 9Router kosong atau melebihi batas 20 MB.");
    const signature = mime === "image/png" ? bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      : mime === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    if (!signature) throw new Error("Data gambar 9Router tidak sesuai dengan tipe file.");
    return { bytes, mimeType: mime, usage: imageUsage(response) };
  }

  async verifyModel(model: string, signal: AbortSignal): Promise<void> {
    const { ids, discovered } = await this.models(signal);
    if (!ids.includes(model)) throw new Error(discovered ? "Selected model is no longer available from 9Router." : "Model discovery unsupported. Set NINE_ROUTER_DEFAULT_MODEL to the administrator-approved model.");
    // Chat tool calling is verified explicitly; Responses is never substituted.
    const response = await this.request("chat/completions", {
      model, messages: [{ role: "user", content: "Call report_capability with supported=true. This checks tool calling only." }],
      tools: [{ type: "function", function: { name: "report_capability", description: "Report tool calling support", parameters: { type: "object", properties: { supported: { type: "boolean" } }, required: ["supported"], additionalProperties: false } } }],
      tool_choice: { type: "function", function: { name: "report_capability" } },
      stream: false,
    }, signal);
    this.check(response);
    let body: any;
    try { body = await response.json(); } catch { throw new Error("9Router chat response is not JSON."); }
    const call = body?.choices?.[0]?.message?.tool_calls?.find((item: any) => item?.function?.name === "report_capability");
    let args: any;
    try { args = JSON.parse(call?.function?.arguments ?? "null"); } catch { /* Invalid tool arguments fail verification below. */ }
    if (args?.supported !== true) throw new Error("Selected model did not return the required Chat Completions tool call. Execution refused; no provider/model fallback.");
  }
}
