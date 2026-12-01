export type ConfirmationRequest = {
  title: string;
  description: string;
  confirmLabel: string;
  destructive: boolean;
  successMessage: string;
};

export class ConfirmationCancelled extends Error {
  constructor() {
    super("Tindakan dibatalkan.");
    this.name = "ConfirmationCancelled";
  }
}

type ConfirmationHandler = (request: ConfirmationRequest) => Promise<boolean>;
let handler: ConfirmationHandler | undefined;

export function registerConfirmationHandler(next: ConfirmationHandler) {
  handler = next;
  return () => { if (handler === next) handler = undefined; };
}

const researchActions: Record<string, string> = {
  create: "Simpan ide baru?", edit: "Simpan perubahan ide?", delete: "Hapus ide ini?",
  backlog: "Pindahkan ide ke backlog?", schedule: "Jadwalkan riset ini?",
  cancel: "Batalkan jadwal riset?", review: "Simpan keputusan riset?",
  run_now: "Jalankan riset sekarang?", settings: "Simpan pengaturan riset?",
};
const contentActions: Record<string, string> = {
  create: "Buat konten ini?", backlog: "Pindahkan konten ke backlog?",
  schedule: "Jadwalkan konten ini?", cancel: "Batalkan jadwal konten?",
  run_now: "Jalankan produksi konten?", review: "Simpan keputusan konten?",
  revise: "Jalankan revisi konten?", settings: "Simpan pengaturan konten?",
};
const imageActions: Record<string, string> = {
  create: "Buat pekerjaan gambar ini?", template_save: "Simpan Master Referensi?",
  template_delete: "Hapus Master Referensi ini?", review: "Simpan keputusan gambar?",
  run_now: "Jalankan pekerjaan gambar?", schedule: "Jadwalkan pekerjaan gambar?",
  cancel: "Batalkan jadwal gambar?", backlog: "Pindahkan gambar ke backlog?",
  retry_failed: "Coba ulang gambar yang gagal?", regenerate: "Buat ulang gambar ini?",
  settings: "Simpan pengaturan gambar?",
};
const commandActions: Record<string, string> = {
  run: "Jalankan scheduler?", pause: "Jeda scheduler?", resume: "Lanjutkan scheduler?",
  stop: "Hentikan scheduler?", execute: "Jalankan issue ini?",
  model: "Ganti model aktif?", commit: "Commit perubahan Git?",
  push: "Push perubahan Git?", pr: "Buat Pull Request?",
  close: "Tutup issue ini?",
};

function describe(path: string, data: unknown): ConfirmationRequest | undefined {
  const payload = data && typeof data === "object" ? data as Record<string, unknown> : {};
  const action = typeof payload.action === "string" ? payload.action : "";
  const name = typeof payload.name === "string" ? payload.name : "";
  const callback = typeof payload.data === "string" ? payload.data : "";
  let title: string | undefined;
  let destructive = false;
  if (path === "/api/news-monitor") {
    title = action === "settings" ? "Simpan pengaturan Pantauan Berita?" : action === "preview" ? "Ambil pratinjau tanpa mengirim Telegram?" : "Ambil berita dan kirim sesuai pengaturan aktif?";
  } else if (path === "/api/content-research") {
    title = researchActions[action] || "Terapkan perubahan riset?";
    destructive = action === "delete";
  } else if (path === "/api/content-research/discover") {
    title = "Cari ide untuk produk ini?";
  } else if (path === "/api/content-generator") {
    title = contentActions[action] || "Terapkan perubahan konten?";
  } else if (path === "/api/image-generator") {
    title = imageActions[action] || "Terapkan perubahan gambar?";
    destructive = action === "template_delete";
  } else if (path === "/api/telegram-settings") {
    title = "Simpan pengaturan Telegram?";
  } else if (path === "/api/ticket/confirm") {
    title = "Konfirmasi perubahan tiket GitHub?";
  } else if (path === "/api/ticket/schedule") {
    title = "Jadwalkan tiket ini?";
  } else if (path === "/api/command") {
    title = commandActions[name];
    destructive = name === "push" || name === "close";
  } else if (path === "/api/callback") {
    title = callback === "git:commit_push" ? "Setujui dan push perubahan Git?"
      : callback === "git:save" ? "Simpan perubahan Git untuk nanti?"
      : callback === "git:revision" ? "Minta revisi Git?"
      : "Jalankan tindakan ini?";
    destructive = callback === "git:commit_push";
  } else if (path === "/api/revision") {
    title = "Kirim instruksi revisi Git?";
  } else if (path === "/api/image-generator/test-vision") {
    title = "Uji kemampuan model Vision?";
  } else if (path === "/api/image-generator/templates/analyze") {
    title = "Analisis gambar referensi dengan Vision?";
  }
  if (!title) return undefined;
  const successMessage = action === "create" ? "Berhasil ditambahkan."
    : action === "edit" ? "Perubahan berhasil disimpan."
    : action === "delete" || action === "template_delete" ? "Berhasil dihapus."
    : action === "template_save" ? "Master Referensi berhasil disimpan."
    : action === "review" ? "Keputusan berhasil disimpan."
    : action === "settings" || path === "/api/telegram-settings" ? "Pengaturan berhasil disimpan."
    : action === "schedule" || path === "/api/ticket/schedule" ? "Jadwal berhasil disimpan."
    : path === "/api/ticket/confirm" ? "Tiket berhasil disimpan."
    : path === "/api/content-research/discover" ? "Pencarian ide selesai."
    : path === "/api/image-generator/templates/analyze" ? "Analisis Vision selesai; hasil siap ditinjau."
    : path === "/api/image-generator/test-vision" ? "Uji Vision selesai."
    : "Tindakan berhasil dijalankan.";
  return {
    title,
    description: destructive
      ? "Tindakan ini dapat mengubah atau menghapus data. Periksa pilihan Anda sebelum melanjutkan."
      : "Perubahan akan diterapkan setelah Anda mengonfirmasi.",
    confirmLabel: destructive ? "Ya, lanjutkan" : "Konfirmasi",
    destructive,
    successMessage,
  };
}

export async function confirmBeforeRequest(path: string, data: unknown) {
  const request = describe(path, data);
  if (!request) return undefined;
  if (!handler) throw new Error("Dialog konfirmasi belum tersedia.");
  if (!(await handler(request))) throw new ConfirmationCancelled();
  return request;
}
