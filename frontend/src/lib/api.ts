let csrf = "";
export async function api<T = any>(path: string, data?: unknown): Promise<T> {
  const response = await fetch(path, { method: data === undefined ? "GET" : "POST", credentials: "same-origin", headers: { ...(data === undefined ? {} : { "Content-Type": "application/json", "X-CSRF-Token": csrf }) }, body: data === undefined ? undefined : JSON.stringify(data) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Permintaan gagal.");
  return result;
}
export async function upload<T = any>(path: string, body: FormData): Promise<T> {
  const response = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "X-CSRF-Token": csrf }, body });
  const result = await response.json(); if (!response.ok) throw new Error(result.error || "Unggahan gagal."); return result;
}
export function setCsrf(value: string) { csrf = value; }
