import type { AIConfig } from "./config";

export class NineRouterClient {
  constructor(private config: AIConfig) {}

  private async request(path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    try {
      return await fetch(`${this.config.baseUrl}/${path}`, {
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${this.config.apiKey}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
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
