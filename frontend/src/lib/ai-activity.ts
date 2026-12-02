import { useSyncExternalStore } from "react";
let activity: { id: string; label: string }[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
export function trackAIRequest(path: string, data?: unknown): () => void {
  const input = data as { action?: string; name?: string } | undefined;
  const label = path === "/api/content-research/discover" ? "Pencarian ide sedang diproses"
    : path === "/api/image-generator/test-vision" ? "Uji model Vision sedang diproses"
    : path === "/api/image-generator/templates/analyze" ? "Vision sedang menganalisis gambar"
    : path === "/api/image-generator" && input?.action === "template_save" ? "Konfigurasi referensi sedang diproses"
    : path === "/api/command" && ["execute", "run", "resume"].includes(input?.name ?? "") ? "Permintaan eksekusi AI sedang diproses" : "";
  if (!label) return () => {};
  const id = crypto.randomUUID();
  activity = [...activity, { id, label }]; emit();
  return () => { activity = activity.filter(item => item.id !== id); emit(); };
}
export function useAIRequests() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => activity);
}
