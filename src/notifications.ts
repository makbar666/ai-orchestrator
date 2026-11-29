import { redact } from "./secrets";

export async function safeNotification(label: string, send: (signal: AbortSignal) => Promise<boolean | void>, log: (message: string) => void): Promise<boolean | "disabled"> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      if (await send(controller.signal) === false) {
        log(`[telegram ${label}] notification disabled`);
        return "disabled";
      }
      log(`[telegram ${label}] delivered (attempt ${attempt})`);
      return true;
    } catch (error: any) {
      const code = Number(error?.error_code) || undefined;
      log(redact(`[telegram ${label}] notification failed: ${code ? `HTTP ${code}` : "network/timeout"}; attempt ${attempt}/3; execution status unchanged`));
      if (code && code < 500 && code !== 429) return false;
      const delay = code === 429 ? Number(error?.parameters?.retry_after ?? 1) * 1000 : attempt * 500;
      if (attempt === 3 || delay > 2000) return false;
      await Bun.sleep(delay);
    } finally { clearTimeout(timer); }
  }
  return false;
}
