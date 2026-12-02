import { confirmBeforeRequest } from "./confirm";
import { showToast } from "./toast";
import { trackAIRequest } from "./ai-activity";

let csrf = "";

export async function api<T = any>(path: string, data?: unknown): Promise<T> {
  const confirmation = data === undefined ? undefined : await confirmBeforeRequest(path, data);
  const finish = data === undefined ? () => {} : trackAIRequest(path, data);
  try {
    const response = await fetch(path, {
      method: data === undefined ? "GET" : "POST",
      credentials: "same-origin",
      headers: data === undefined ? {} : { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Permintaan gagal.");
    if (confirmation && path !== "/api/image-generator/test-vision" && path !== "/api/content-research/discover"
      && !(path === "/api/image-generator" && (data as { action?: string }).action === "template_save")) {
      showToast("success", confirmation.successMessage);
    }
    return result;
  } catch (error) {
    if (confirmation) showToast("error", error instanceof Error ? error.message : "Permintaan gagal.");
    throw error;
  } finally { finish(); }
}

export async function upload<T = any>(path: string, body: FormData): Promise<T> {
  const confirmation = await confirmBeforeRequest(path, body);
  const finish = trackAIRequest(path);
  try {
    const response = await fetch(path, {
      method: "POST", credentials: "same-origin", headers: { "X-CSRF-Token": csrf }, body,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unggahan gagal.");
    if (confirmation) showToast("success", confirmation.successMessage);
    return result;
  } catch (error) {
    if (confirmation || path === "/api/image-generator/templates/file") {
      showToast("error", error instanceof Error ? error.message : "Unggahan gagal.");
    }
    throw error;
  } finally { finish(); }
}

export function setCsrf(value: string) { csrf = value; }
