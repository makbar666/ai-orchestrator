let csrf = "";
let view = "dashboard";
let current = null;
let telegramDefinitions = null;
const byId = (id) => document.getElementById(id);
const titles = { dashboard: "Dasbor", projects: "Proyek", tickets: "Tiket", "idea-bank": "Bank Ide", "research-queue": "Antrean Riset", "research-results": "Hasil Riset", "approved-research": "Riset Disetujui", "content-create": "Buat Konten", "content-queue": "Antrean Konten", "content-results": "Hasil Konten", "approved-content": "Konten Disetujui", "image-create": "Buat Gambar", "image-queue": "Antrean Gambar", "image-results": "Hasil Gambar", "approved-images": "Gambar Disetujui", "image-templates": "Master Referensi", ai: "Kontrol AI", git: "Pengelola Git", logs: "Log", "telegram-settings": "Pengaturan Telegram" };
const researchPages = new Set(["idea-bank", "research-queue", "research-results", "approved-research"]);
const contentPages = new Set(["content-create", "content-queue", "content-results", "approved-content"]);
const imagePages = new Set(["image-create", "image-queue", "image-results", "approved-images", "image-templates"]);
const imageOutputLabels = { "Instagram Feed": "Feed Instagram", "Carousel Cover": "Sampul Carousel", "Carousel Slide": "Slide Carousel", Poster: "Poster", Thumbnail: "Gambar Mini", "Image Prompt Only": "Prompt Gambar Saja" };
const imageStyleLabels = { Profesional: "Profesional", Minimalis: "Minimalis", Modern: "Modern", "Flat Illustration": "Ilustrasi Datar", Realistic: "Realistis", "Clean Business": "Bisnis Rapi" };
let researchState = null;
let contentState = null;
let contentRefreshing = false;
let imageState = null;
let imageRefreshing = false;
let pendingImageAnalysis = null;

// Modal Functions
function openTicketModal(ticketData = null) {
  const modal = byId("ticket-modal");
  const title = byId("ticket-modal-title");
  const form = byId("ticket-form");
  
  if (ticketData) {
    title.textContent = "Edit Tiket";
    byId("ticket-number").value = ticketData.number;
    byId("ticket-repo").value = ticketData.repository;
    byId("ticket-title").value = ticketData.title;
    byId("ticket-body").value = ticketData.body || "";
    byId("ticket-priority").value = ticketData.priority || "medium";
    byId("ticket-ready").checked = ticketData.ready || false;
    byId("ticket-mode").value = ticketData.mode || "run_now";
  } else {
    title.textContent = "Buat Tiket Baru";
    form.reset();
    byId("ticket-number").value = "";
  }
  
  modal.classList.remove("hidden");
}

function closeTicketModal() {
  const modal = byId("ticket-modal");
  modal.classList.add("hidden");
  byId("ticket-form").reset();
  byId("ticket-number").value = "";
}

// Table Rendering Functions
function renderProjectTable(projects) {
  const tbody = byId("project-list");
  tbody.replaceChildren();
  
  if (!projects || projects.length === 0) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="2" style="text-align: center; color: #929299;">Tidak ada proyek</td>';
    tbody.append(row);
    return;
  }
  
  for (const project of projects) {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${project.full_name}</td>
      <td><span class="table-badge badge-ready">Aktif</span></td>
    `;
    tbody.append(row);
  }
}

function renderTicketTable(tasks) {
  const tbody = byId("ticket-list");
  tbody.replaceChildren();
  
  if (!tasks || tasks.length === 0) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="6" style="text-align: center; color: #929299;">Tidak ada tiket</td>';
    tbody.append(row);
    return;
  }
  
  for (const item of tasks) {
    const row = document.createElement("tr");
    const priorityClass = item.priority ? `badge-${item.priority}` : "badge-none";
    const statusBadge = item.ready ? '<span class="table-badge badge-ready">Ready</span>' : '<span class="table-badge badge-pending">Pending</span>';
    
    row.innerHTML = `
      <td>#${item.number}</td>
      <td>${item.title}</td>
      <td>${item.repository}</td>
      <td><span class="table-badge ${priorityClass}">${item.priority || "none"}</span></td>
      <td>${statusBadge}</td>
      <td>
        <div class="table-actions">
          <button class="table-btn" onclick="editTicket('${item.repository}', ${item.number})">Edit</button>
          <button class="table-btn table-btn-primary" onclick="scheduleTicket('${item.repository}', ${item.number})">Jadwal</button>
        </div>
      </td>
    `;
    tbody.append(row);
  }
}

function renderScheduleTable(queue) {
  const tbody = byId("schedule-list");
  tbody.replaceChildren();
  
  if (!queue || queue.length === 0) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="4" style="text-align: center; color: #929299;">Tidak ada antrean</td>';
    tbody.append(row);
    return;
  }
  
  for (const item of queue) {
    const row = document.createElement("tr");
    const scheduledTime = item.at ? makassarLabel(item.at) : "Segera";
    
    row.innerHTML = `
      <td>#${item.number}</td>
      <td>${item.title}</td>
      <td>${item.repository}</td>
      <td>${scheduledTime}</td>
    `;
    tbody.append(row);
  }
}

// Global functions for inline onclick
window.editTicket = async function(repository, number) {
  if (!current) return;
  const task = current.tasks.find(t => t.repository === repository && t.number === number);
  if (task) openTicketModal(task);
};

window.scheduleTicket = async function(repository, number) {
  const mode = prompt("Mode: run_now, scheduled, atau backlog?", "run_now");
  if (!mode || !["run_now", "scheduled", "backlog"].includes(mode)) return;
  
  let at = null;
  if (mode === "scheduled") {
    const timeStr = prompt("Waktu (format: YYYY-MM-DDTHH:MM, zona waktu WITA):");
    if (!timeStr) return;
    at = new Date(`${timeStr}:00+08:00`).toISOString();
  }
  
  await run(() => api("/api/ticket/schedule", { repository, issue: number, mode, at }));
};

function setResearchMenu(open) {
  byId("research-toggle").setAttribute("aria-expanded", String(open));
  byId("research-links").hidden = !open;
}

function setContentMenu(open) {
  byId("content-toggle").setAttribute("aria-expanded", String(open));
  byId("content-links").hidden = !open;
}

function setImageMenu(open) {
  byId("image-toggle").setAttribute("aria-expanded", String(open));
  byId("image-links").hidden = !open;
}

function showLoading() {
  const modal = byId("loading-modal");
  if (modal) modal.classList.remove("hidden");
}

function hideLoading() {
  const modal = byId("loading-modal");
  if (modal) modal.classList.add("hidden");
}

async function api(path, data, silent = false) {
  if (!silent) showLoading();
  try {
    const multipart = data instanceof FormData;
    const response = await fetch(path, {
      method: data === undefined ? "GET" : "POST",
      headers: data === undefined ? {} : { ...(multipart ? {} : { "Content-Type": "application/json" }), "X-CSRF-Token": csrf },
      body: data === undefined ? undefined : multipart ? data : JSON.stringify(data),
      credentials: "same-origin",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Permintaan gagal.");
    return result;
  } finally {
    if (!silent) hideLoading();
  }
}

function notice(text) {
  const element = byId("notice");
  element.textContent = text;
  element.classList.toggle("hidden", !text);
}

function showCards(cards) {
  const target = byId("response");
  target.replaceChildren();
  for (const card of cards) {
    const block = document.createElement("div");
    block.className = "response-card";
    const body = document.createElement("pre");
    body.className = "whitespace-pre-wrap break-words text-sm leading-relaxed";
    body.textContent = card.text;
    block.append(body);
    if (card.buttons?.length) {
      const actions = document.createElement("div");
      actions.className = "mt-4 flex flex-wrap gap-2";
      for (const button of card.buttons) {
        const element = document.createElement("button");
        element.className = "action-button";
        element.textContent = button.text;
        element.addEventListener("click", () => run(() => api("/api/callback", { data: button.data })));
        actions.append(element);
      }
      block.append(actions);
    }
    target.append(block);
  }
  target.classList.toggle("hidden", !cards.length);
  target.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function run(operation) {
  notice("");
  try {
    const result = await operation();
    if (result.cards) showCards(result.cards);
    else if (result.message) notice(result.message);
    await refresh();
    return result;
  } catch (error) {
    notice(error.message);
  }
}

function text(id, value) { byId(id).textContent = value; }
function makassarInput(iso) {
  return new Date(Date.parse(iso) + 8 * 60 * 60_000).toISOString().slice(0, 16);
}
function makassarLabel(iso) {
  return new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) + " WITA";
}
function selectedTime() {
  const value = byId("ticket-time").value;
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) throw new Error("Pilih tanggal dan waktu WITA.");
  const at = new Date(`${value}:00+08:00`).toISOString();
  if (Date.parse(at) <= Date.now()) throw new Error("Waktu terjadwal harus di masa depan.");
  return at;
}

function render(data) {
  current = data;
  text("project-count", String(data.projectCount));
  text("task-count", String(data.taskCount));
  text("scheduler-status", data.scheduler);
  text("active-model", data.model);
  text("recent-activity", [data.pending?.result, ...(data.activity || [])].filter(Boolean).slice(0, 3).join("\n\n") || "Belum ada aktivitas.");
  text("logs-content", data.logs || "Belum ada log.");
  text("result-content", data.result || "Belum ada hasil.");
  const projects = byId("project-list");
  projects.replaceChildren();
  for (const project of data.projects) {
    const row = document.createElement("div");
    row.className = "py-3 text-sm font-medium";
    row.textContent = project.full_name;
    projects.append(row);
  }
  const repoSelect = byId("ticket-repo");
  const chosen = repoSelect.value;
  repoSelect.replaceChildren();
  for (const project of data.projects) {
    const option = document.createElement("option");
    option.value = project.full_name;
    option.textContent = project.full_name;
    repoSelect.append(option);
  }
  if (chosen) repoSelect.value = chosen;
  const tickets = byId("ticket-list");
  tickets.replaceChildren();
  for (const item of data.tasks) {
    const row = document.createElement("div");
    row.className = "flex items-start justify-between gap-3 py-3";
    const info = document.createElement("div");
    const title = document.createElement("p");
    title.className = "text-sm font-medium";
    title.textContent = `#${item.number} · ${item.title}`;
    const meta = document.createElement("p");
    meta.className = "mt-1 text-xs text-slate-500";
    meta.textContent = `${item.repository} · ${item.priority} · ${item.ready ? "Ready" : "Belum Ready"} · ${item.schedule?.mode === "scheduled" ? makassarLabel(item.schedule.at) : item.schedule?.mode === "backlog" ? "Backlog" : "Jalankan sekarang"}${item.attempted ? " · Sudah dicoba" : ""}`;
    info.append(title, meta);
    const edit = document.createElement("button");
    edit.className = "text-link";
    edit.textContent = "Ubah";
    edit.addEventListener("click", () => {
      byId("ticket-repo").value = item.repository;
      byId("ticket-number").value = item.number;
      byId("ticket-title").value = item.title;
      byId("ticket-body").value = item.body;
      byId("ticket-priority").value = item.priority;
      byId("ticket-ready").checked = item.ready;
      byId("ticket-mode").value = item.schedule?.mode || "run_now";
      byId("ticket-time").value = item.schedule?.at ? makassarInput(item.schedule.at) : "";
      byId("ticket-mode").dispatchEvent(new Event("change"));
      byId("ticket-form").scrollIntoView({ behavior: "smooth" });
    });
    row.append(info, edit);
    tickets.append(row);
  }
  const scheduleList = byId("schedule-list");
  scheduleList.replaceChildren();
  for (const item of data.tasks.filter((task) => task.schedule?.mode === "scheduled" && !task.attempted).sort((a, b) => Date.parse(a.schedule.at) - Date.parse(b.schedule.at))) {
    const row = document.createElement("div");
    row.className = "flex flex-wrap items-center justify-between gap-3 py-3 text-sm";
    const label = document.createElement("span");
    label.textContent = `${item.repository} #${item.number} · ${makassarLabel(item.schedule.at)}`;
    const actions = document.createElement("div");
    actions.className = "flex gap-2";
    const reschedule = document.createElement("button");
    reschedule.className = "action-button";
    reschedule.textContent = "Jadwal ulang";
    reschedule.addEventListener("click", async () => {
      const value = prompt("Waktu baru (WITA, format YYYY-MM-DD HH:mm)", makassarInput(item.schedule.at).replace("T", " "));
      if (value === null) return;
      if (!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(value)) { notice("Format waktu tidak valid."); return; }
      const parsed = Date.parse(`${value.replace(" ", "T")}:00+08:00`);
      if (!Number.isFinite(parsed) || parsed <= Date.now()) { notice("Waktu baru harus valid dan di masa depan."); return; }
      const at = new Date(parsed).toISOString();
      await run(() => api("/api/ticket/schedule", { repository: item.repository, issue: item.number, mode: "scheduled", at }));
    });
    const cancel = document.createElement("button");
    cancel.className = "action-button";
    cancel.textContent = "Batalkan jadwal";
    cancel.addEventListener("click", () => run(() => api("/api/ticket/schedule", { repository: item.repository, issue: item.number, mode: "backlog" })));
    actions.append(reschedule, cancel);
    row.append(label, actions);
    scheduleList.append(row);
  }
  if (!scheduleList.childElementCount) scheduleList.textContent = "Belum ada tiket terjadwal.";
  text("connection", "Terhubung");
  byId("connection").classList.remove("is-offline");
}

async function refresh() {
  try { render(await api("/api/overview")); }
  catch (error) {
    text("connection", "Terputus");
    byId("connection").classList.add("is-offline");
    if (error.message.includes("Sesi")) location.reload();
  }
}

function page(name) {
  if (researchPages.has(name)) setResearchMenu(true);
  if (contentPages.has(name)) setContentMenu(true);
  if (imagePages.has(name)) setImageMenu(true);
  const change = () => {
    for (const section of document.querySelectorAll(".page")) section.classList.toggle("hidden", section.id !== `page-${name}`);
    for (const button of document.querySelectorAll(".nav")) {
      const active = button.dataset.page === name;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    byId("research-toggle").classList.toggle("is-active", researchPages.has(name));
    byId("content-toggle").classList.toggle("is-active", contentPages.has(name));
    byId("image-toggle").classList.toggle("is-active", imagePages.has(name));
    text("page-title", titles[name]);
    byId("response").classList.add("hidden");
  };
  if (name !== view && document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(change);
  else change();
  view = name;
  if (name === "telegram-settings" && csrf) loadTelegramSettings().catch((error) => notice(error.message));
  if (researchPages.has(name) && csrf) refreshResearch().catch((error) => notice(error.message));
  if (contentPages.has(name) && csrf) refreshContent().catch((error) => notice(error.message));
  if (name === "content-create" && csrf) loadContentModels().catch((error) => notice(error.message));
  if (imagePages.has(name) && csrf) refreshImages().catch((error) => notice(error.message));
  if (name === "image-create" && csrf) loadImageModels().catch((error) => notice(error.message));
}

function researchButton(label, callback) {
  const button = document.createElement("button");
  button.type = "button"; button.className = "action-button"; button.textContent = label;
  button.addEventListener("click", callback);
  return button;
}

async function loadResearchModels() {
  const select = byId("research-model");
  const chosen = select.value;
  select.replaceChildren();
  const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = "Pilih model"; select.append(placeholder);
  try {
    const data = await api("/api/content-research/models");
    for (const id of data.ids) { const option = document.createElement("option"); option.value = id; option.textContent = id; select.append(option); }
    if (chosen && data.ids.includes(chosen)) select.value = chosen;
    byId("research-model-note").textContent = data.discovered ? "Model tersedia dari 9Router." : "Penemuan model tidak tersedia; hanya model bawaan administrator yang dapat digunakan.";
  } catch (error) { byId("research-model-note").textContent = `Model belum dapat dimuat: ${error.message}`; }
}

async function researchAction(input) {
  if (input.action === "run_now") notice("Riset sedang berjalan. Tunggu hasil dari 9Router...");
  const result = await run(() => api("/api/content-research", input));
  await refreshResearch();
  return Boolean(result);
}

function researchLocal(iso) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: researchState.timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(" ", "T");
}

function researchIso(local) {
  const value = local.replace(" ", "T");
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) throw new Error("Format waktu harus YYYY-MM-DD HH:mm.");
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: researchState.timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  let guess = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(guess)) throw new Error("Waktu tidak valid.");
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
    const shown = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
    guess += Date.parse(`${value}:00Z`) - Date.parse(`${shown}Z`);
  }
  const iso = new Date(guess).toISOString();
  if (researchLocal(iso) !== value || guess <= Date.now()) throw new Error("Pilih waktu lokal yang valid di masa depan.");
  return iso;
}

function researchCard(idea) {
  const row = document.createElement("article"); row.className = "response-card";
  const heading = document.createElement("h4"); heading.className = "font-semibold"; heading.textContent = idea.title;
  const meta = document.createElement("p"); meta.className = "mt-1 text-sm text-muted";
  const statuses = { draft: "Draf", backlog: "Backlog", queued: "Terjadwal", running: "Berjalan", review: "Perlu tinjauan", failed: "Gagal" };
  const priorities = { urgent: "Mendesak", high: "Tinggi", medium: "Sedang", low: "Rendah" };
  meta.textContent = `${statuses[idea.status]} · ${idea.category} · ${priorities[idea.priority]} · ${idea.model}${idea.scheduledAt ? ` · ${researchLocal(idea.scheduledAt).replace("T", " ")} ${researchState.timeZone}` : ""}`;
  const description = document.createElement("p"); description.className = "mt-3 whitespace-pre-wrap text-sm"; description.textContent = idea.description;
  row.append(heading, meta, description);
  if (idea.error) { const error = document.createElement("p"); error.className = "mt-2 text-sm text-amber-400"; error.textContent = idea.error; row.append(error); }
  return row;
}

function scheduleResearch(idea) {
  const value = prompt(`Waktu riset (${researchState.timeZone}, YYYY-MM-DD HH:mm)`, idea.scheduledAt ? researchLocal(idea.scheduledAt).replace("T", " ") : researchLocal(new Date(Date.now() + 10 * 60_000).toISOString()).replace("T", " "));
  if (value === null) return;
  try { researchAction({ action: "schedule", id: idea.id, scheduledAt: researchIso(value) }); }
  catch (error) { notice(error.message); }
}

function formatResult(version) {
  const result = version.result;
  const list = (title, values) => `${title}:\n${values.map((item) => `• ${item}`).join("\n") || "Belum ada"}`;
  const tokens = version.usage;
  return `Analisis berdasarkan masukan, tanpa verifikasi web.\n\nRingkasan:\n${result.summary}\n\n${list("Wawasan utama", result.keyInsights)}\n\n${list("Target audiens", result.targetAudience)}\n\n${list("Masalah audiens", result.painPoints)}\n\n${list("Sudut konten", result.contentAngles)}\n\n${list("Ide turunan", result.derivedIdeas)}\n\n${list("Format", result.formats)}\n\nToken: input ${tokens.promptTokens ?? "tidak tersedia"}, output ${tokens.completionTokens ?? "tidak tersedia"}, total ${tokens.totalTokens ?? "tidak tersedia"}`;
}

function versionCard(idea, version, canCreate = false) {
  const details = document.createElement("details"); details.className = "response-card";
  const summary = document.createElement("summary"); summary.className = "cursor-pointer font-semibold";
  const reviews = { pending: "Menunggu tinjauan", approved: "Disetujui", rejected: "Ditolak", revision_requested: "Revisi diminta" };
  summary.textContent = `${idea.title} · Versi ${version.number} · ${reviews[version.review]}`;
  const meta = document.createElement("p"); meta.className = "mt-2 text-sm text-muted"; meta.textContent = `${version.model} · ${new Date(version.createdAt).toLocaleString("id-ID", { timeZone: researchState.timeZone })} ${researchState.timeZone}`;
  const body = document.createElement("pre"); body.className = "mt-3 whitespace-pre-wrap break-words text-sm"; body.textContent = formatResult(version);
  const actions = document.createElement("div"); actions.className = "mt-3 flex flex-wrap gap-2";
  actions.append(researchButton("Salin hasil", async () => { try { await navigator.clipboard.writeText(formatResult(version)); notice("Hasil disalin."); } catch { notice("Gagal menyalin hasil."); } }));
  if (version.review === "pending") {
    for (const [label, decision] of [["Setujui", "approved"], ["Tolak", "rejected"]]) actions.append(researchButton(label, () => researchAction({ action: "review", id: idea.id, number: version.number, decision })));
    actions.append(researchButton("Minta revisi", () => { const revisionRequest = prompt("Instruksi revisi untuk versi berikutnya"); if (revisionRequest?.trim()) researchAction({ action: "review", id: idea.id, number: version.number, decision: "revision_requested", revisionRequest }); }));
  }
  if (version.review === "revision_requested" && idea.versions.at(-1)?.number === version.number) actions.append(researchButton("Jalankan revisi", () => researchAction({ action: "run_now", id: idea.id })));
  if (canCreate && version.review === "approved") actions.append(researchButton("Buat Konten", () => openContentFromResearch(idea, version)));
  if (version.revisionRequest) { const note = document.createElement("p"); note.className = "mt-2 text-sm"; note.textContent = `Permintaan revisi: ${version.revisionRequest}`; details.append(summary, meta, body, note, actions); }
  else details.append(summary, meta, body, actions);
  return details;
}

async function refreshResearch() {
  researchState = await api("/api/content-research");
  if (view === "idea-bank") await loadResearchModels();
  byId("research-enabled").checked = researchState.enabled;
  byId("research-timezone").value = researchState.timeZone;
  const ideas = byId("idea-list"), queue = byId("research-queue-list"), results = byId("research-results-list"), approved = byId("approved-research-list");
  for (const target of [ideas, queue, results, approved]) target.replaceChildren();
  for (const idea of researchState.ideas) {
    const row = researchCard(idea);
    const actions = document.createElement("div"); actions.className = "mt-3 flex flex-wrap gap-2";
    actions.append(researchButton("Ubah", () => {
      byId("research-id").value = idea.id;
      for (const [field, key] of [["title", "title"], ["description", "description"], ["category", "category"], ["priority", "priority"], ["audience", "targetAudience"], ["prompt", "customPrompt"], ["model", "model"], ["reference", "referenceText"], ["tokens", "maxOutputTokens"]]) byId(`research-${field}`).value = idea[key];
      page("idea-bank"); byId("research-form").scrollIntoView({ behavior: "smooth" });
    }));
    if (idea.status !== "running") {
      actions.append(researchButton("Riset sekarang", () => researchAction({ action: "run_now", id: idea.id })));
      actions.append(researchButton("Jadwalkan", () => scheduleResearch(idea)));
      actions.append(researchButton("Backlog", () => researchAction({ action: "backlog", id: idea.id })));
      if (idea.status === "queued") actions.append(researchButton("Batalkan jadwal", () => researchAction({ action: "cancel", id: idea.id })));
      actions.append(researchButton("Hapus", () => { if (confirm(`Hapus ${idea.title} dan seluruh riwayatnya?`)) researchAction({ action: "delete", id: idea.id }); }));
    }
    row.append(actions); ideas.append(row);
    if (["queued", "backlog", "running"].includes(idea.status)) {
      const queued = researchCard(idea); const controls = document.createElement("div"); controls.className = "mt-3 flex flex-wrap gap-2";
      if (idea.status !== "running") { controls.append(researchButton("Riset sekarang", () => researchAction({ action: "run_now", id: idea.id })), researchButton("Jadwal ulang", () => scheduleResearch(idea))); if (idea.status === "queued") controls.append(researchButton("Batalkan", () => researchAction({ action: "cancel", id: idea.id }))); }
      queued.append(controls); queue.append(queued);
    }
    for (const version of [...idea.versions].reverse()) {
      results.append(versionCard(idea, version));
      if (version.review === "approved") approved.append(versionCard(idea, version, true));
    }
  }
  if (!ideas.childElementCount) ideas.textContent = "Belum ada ide.";
  if (!queue.childElementCount) queue.textContent = "Antrean dan backlog kosong.";
  if (!results.childElementCount) results.textContent = "Belum ada hasil riset.";
  if (!approved.childElementCount) approved.textContent = "Belum ada hasil yang disetujui.";
}

async function loadContentModels() {
  const select = byId("content-model"), chosen = select.value;
  select.replaceChildren();
  const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = "Pilih model"; select.append(placeholder);
  try {
    const data = await api("/api/content-generator/models");
    for (const id of data.ids) { const option = document.createElement("option"); option.value = id; option.textContent = id; select.append(option); }
    if (chosen && data.ids.includes(chosen)) select.value = chosen;
    byId("content-model-note").textContent = data.discovered ? "Model tersedia dari 9Router." : "Hanya model bawaan administrator yang tersedia.";
  } catch (error) { byId("content-model-note").textContent = `Model belum dapat dimuat: ${error.message}`; }
}

function openContentFromResearch(idea, version) {
  const source = byId("content-source"), value = `${idea.id}:${version.number}`;
  if (![...source.options].some((option) => option.value === value)) { const option = document.createElement("option"); option.value = value; option.textContent = `${idea.title} · Versi ${version.number}`; source.append(option); }
  page("content-create");
  source.value = value;
  byId("content-title").value = idea.title;
  byId("content-audience").value = idea.targetAudience;
  byId("content-instructions").value = "";
}

async function contentAction(input) {
  const result = await run(() => api("/api/content-generator", input));
  await refreshContent();
  return Boolean(result);
}

function contentButton(label, callback) { return researchButton(label, callback); }

function renderGeneratedContent(result, parent) {
  parent.classList.add("content-render");
  const title = document.createElement("h4"); title.className = "mt-3 text-lg font-semibold"; title.textContent = result.title; parent.append(title);
  for (const section of result.sections) {
    if (section.heading) { const heading = document.createElement("h5"); heading.className = "mt-4 font-semibold"; heading.textContent = section.heading; parent.append(heading); }
    for (const paragraph of section.paragraphs) { const p = document.createElement("p"); p.className = "content-paragraph mt-2 whitespace-pre-wrap text-sm"; p.textContent = paragraph; parent.append(p); }
    if (section.bullets.length) { const list = document.createElement("ul"); list.className = "content-list text-sm"; for (const item of section.bullets) { const li = document.createElement("li"); li.textContent = item; list.append(li); } parent.append(list); }
  }
}

function contentVersionCard(job, version, canCreateImage = false) {
  const card = document.createElement("details"); card.className = "response-card";
  const summary = document.createElement("summary"); summary.className = "cursor-pointer font-semibold";
  const reviews = { pending: "Menunggu tinjauan", approved: "Disetujui", rejected: "Ditolak", revision_requested: "Revisi diminta" };
  summary.textContent = `${job.title} · Versi ${version.number} · ${reviews[version.review]}`;
  const meta = document.createElement("p"); meta.className = "mt-2 text-sm text-muted"; meta.textContent = `${job.format} · ${version.model} · Sumber ${job.source.researchTitle} versi ${job.source.version}`;
  const content = document.createElement("div"); content.className = "mt-3 break-words"; renderGeneratedContent(version.result, content);
  const usage = document.createElement("p"); usage.className = "mt-3 text-xs text-muted"; usage.textContent = `Token: input ${version.usage.promptTokens ?? "—"}, output ${version.usage.completionTokens ?? "—"}, total ${version.usage.totalTokens ?? "—"}`;
  const actions = document.createElement("div"); actions.className = "mt-3 flex flex-wrap gap-2";
  const copyText = [version.result.title, ...version.result.sections.flatMap((part) => [part.heading, ...part.paragraphs, ...part.bullets.map((item) => `• ${item}`)])].filter(Boolean).join("\n\n");
  actions.append(contentButton("Salin Konten", async () => { try { await navigator.clipboard.writeText(copyText); notice("Konten disalin."); } catch { notice("Gagal menyalin konten."); } }));
  if (version.review === "pending") {
    for (const [label, decision] of [["Setujui", "approved"], ["Tolak", "rejected"]]) actions.append(contentButton(label, () => contentAction({ action: "review", id: job.id, number: version.number, decision })));
    actions.append(contentButton("Minta Revisi", () => { const revisionRequest = prompt("Instruksi revisi"); if (revisionRequest?.trim()) contentAction({ action: "review", id: job.id, number: version.number, decision: "revision_requested", revisionRequest }); }));
  }
  if (version.review === "revision_requested" && job.versions.at(-1)?.number === version.number) actions.append(contentButton("Jalankan Revisi", () => contentAction({ action: "revise", id: job.id })));
  if (canCreateImage && version.review === "approved") actions.append(contentButton("Buat Gambar", () => openImageFromContent(job, version)));
  card.append(summary, meta, content, usage, actions); return card;
}

async function refreshContent() {
  if (contentRefreshing) return;
  contentRefreshing = true;
  try {
  const [state, research] = await Promise.all([api("/api/content-generator", undefined, true), api("/api/content-research", undefined, true)]);
  contentState = state; researchState = research;
  const source = byId("content-source"), selected = source.value;
  source.replaceChildren(); const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = "Pilih versi riset disetujui"; source.append(placeholder);
  const approved = [];
  for (const idea of research.ideas) for (const version of idea.versions) if (version.review === "approved") approved.push({ idea, version });
  for (const { idea, version } of approved) { const option = document.createElement("option"); option.value = `${idea.id}:${version.number}`; option.textContent = `${idea.title} · Versi ${version.number}`; source.append(option); }
  if (selected) source.value = selected;
  byId("content-enabled").checked = state.enabled; byId("content-timezone").value = state.timeZone;
  const queue = byId("content-queue-list"), results = byId("content-results-list"), bank = byId("approved-content-list");
  for (const target of [queue, results, bank]) target.replaceChildren();
  const statuses = { draft: "Draf", backlog: "Backlog", queued: "Terjadwal", running: "Berjalan", review: "Perlu tinjauan", failed: "Gagal" };
  for (const job of state.jobs) {
    if (["queued", "backlog", "draft", "running", "failed"].includes(job.status)) {
      const row = document.createElement("article"); row.className = "response-card";
      const heading = document.createElement("h4"); heading.className = "font-semibold"; heading.textContent = job.title;
      const detail = document.createElement("p"); detail.className = "mt-2 text-sm text-muted"; detail.textContent = `${statuses[job.status]} · ${job.format} · ${job.source.researchTitle} versi ${job.source.version}${job.scheduledAt ? ` · ${new Date(job.scheduledAt).toLocaleString("id-ID", { timeZone: state.timeZone })}` : ""}`;
      row.append(heading, detail);
      if (job.error) { const error = document.createElement("p"); error.className = "mt-2 text-sm text-amber-400"; error.textContent = job.error; row.append(error); }
      const actions = document.createElement("div"); actions.className = "mt-3 flex flex-wrap gap-2";
      if (job.status !== "running") { actions.append(contentButton("Jalankan", () => contentAction({ action: "run_now", id: job.id })), contentButton("Jadwalkan ulang", () => scheduleContent(job))); if (job.status === "queued") actions.append(contentButton("Batalkan jadwal", () => contentAction({ action: "cancel", id: job.id }))); actions.append(contentButton("Backlog", () => contentAction({ action: "backlog", id: job.id }))); }
      row.append(actions); queue.append(row);
    }
    if (job.status === "failed") { const failure = document.createElement("article"); failure.className = "response-card"; const heading = document.createElement("h4"); heading.className = "font-semibold"; heading.textContent = `${job.title} · Gagal`; const error = document.createElement("p"); error.className = "mt-2 text-sm text-amber-400 whitespace-pre-wrap"; error.textContent = job.error || "Produksi konten gagal."; failure.append(heading, error); results.append(failure); }
    for (const version of [...job.versions].reverse()) { results.append(contentVersionCard(job, version)); if (version.review === "approved") bank.append(contentVersionCard(job, version, true)); }
  }
  if (!queue.childElementCount) queue.textContent = "Antrean dan backlog kosong.";
  if (!results.childElementCount) results.textContent = "Belum ada hasil konten.";
  if (!bank.childElementCount) bank.textContent = "Belum ada konten yang disetujui.";
  } finally { contentRefreshing = false; }
}

function scheduleContent(job) {
  const value = prompt(`Waktu jadwal (${contentState.timeZone}, YYYY-MM-DD HH:mm)`, job.scheduledAt ? contentLocal(job.scheduledAt).replace("T", " ") : "");
  if (!value) return;
  try { contentAction({ action: "schedule", id: job.id, scheduledAt: contentIso(value) }); } catch (error) { notice(error.message); }
}

function contentLocal(iso) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: contentState.timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(" ", "T");
}

function contentIso(local) {
  const value = local.replace("T", " ").slice(0, 16);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) throw new Error("Format waktu harus YYYY-MM-DD HH:mm.");
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: contentState.timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  let guess = Date.parse(`${value}:00Z`);
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
    guess += Date.parse(`${value}:00Z`) - Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
  }
  const iso = new Date(guess).toISOString();
  if (contentLocal(iso) !== value || guess <= Date.now()) throw new Error("Pilih waktu lokal yang valid di masa depan.");
  return iso;
}

function openImageFromContent(job, version) {
  const source = byId("image-source"), value = `${job.id}:${version.number}`;
  if (![...source.options].some((option) => option.value === value)) { const option = document.createElement("option"); option.value = value; option.textContent = `${job.title} · Versi ${version.number}`; source.append(option); }
  page("image-create"); source.value = value;
  byId("image-title").value = job.title;
}

async function loadImageModels() {
  const select = byId("image-model"), chosen = select.value;
  select.replaceChildren();
  const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = "Pilih Model gambar"; select.append(placeholder);
  try {
    const data = await api("/api/image-generator/models");
    for (const id of data.ids) { const option = document.createElement("option"); option.value = id; option.textContent = id; select.append(option); }
    if (chosen && data.ids.includes(chosen)) select.value = chosen;
    byId("image-model-note").textContent = data.ids.length ? "Model gambar tersedia dari 9Router." : "Model gambar belum tersedia. Prompt Gambar Saja tetap dapat digunakan.";
  } catch (error) { byId("image-model-note").textContent = `Model gambar belum dapat dimuat: ${error.message}`; }
  byId("image-model").required = byId("image-output").value !== "Image Prompt Only";
  await refreshReferenceCompatibility();
}

async function imageAction(input) {
  const result = await run(() => api("/api/image-generator", input));
  await refreshImages();
  return Boolean(result);
}

function imageButton(label, callback) { return researchButton(label, callback); }

function imageVersionCard(job, version) {
  const card = document.createElement("details"); card.className = "response-card image-card";
  const summary = document.createElement("summary"); summary.className = "cursor-pointer font-semibold";
  const reviews = { pending: "Menunggu tinjauan", approved: "Disetujui", rejected: "Ditolak", revision_requested: "Revisi diminta" };
  const imageIndex = version.imageIndex || 1;
  summary.textContent = `${job.title} · Gambar ${imageIndex}/${job.count || 1} · Versi ${version.number} · ${reviews[version.review]}`;
  const meta = document.createElement("p"); meta.className = "mt-2 text-sm text-muted"; meta.textContent = `${imageOutputLabels[job.outputType]} · ${job.ratio} · ${imageStyleLabels[job.style]} · ${version.model || "Tanpa Model"} · Sumber ${job.source.contentTitle} versi ${job.source.version}${job.templateSnapshot ? ` · Master Referensi: ${job.templateSnapshot.name}` : ""}`;
  const prompt = document.createElement("p"); prompt.className = "mt-3 whitespace-pre-wrap break-words text-sm"; prompt.textContent = version.finalPrompt;
  const actions = document.createElement("div"); actions.className = "mt-3 flex flex-wrap gap-2";
  actions.append(imageButton("Salin Prompt", async () => { try { await navigator.clipboard.writeText(version.finalPrompt); notice("Prompt gambar disalin."); } catch { notice("Gagal menyalin prompt."); } }));
  if (version.filePath && version.mimeType) {
    const image = document.createElement("img"); image.className = "image-preview mt-3"; image.src = `/api/image-generator/file/${encodeURIComponent(job.id)}/${version.number}`; image.alt = `${job.title}, versi ${version.number}`; image.loading = "lazy"; image.referrerPolicy = "no-referrer"; card.append(summary, meta, image, prompt);
    const download = document.createElement("a"); download.className = "action-button"; download.href = `/api/image-generator/file/${encodeURIComponent(job.id)}/${version.number}?download=1`; download.download = `magetask-${job.id}-${version.number}.${version.mimeType === "image/jpeg" ? "jpg" : version.mimeType === "image/webp" ? "webp" : "png"}`; download.textContent = "Unduh Gambar"; actions.append(download);
  } else card.append(summary, meta, prompt);
  if (version.review === "pending") {
    for (const [label, decision] of [["Setujui", "approved"], ["Tolak", "rejected"]]) actions.append(imageButton(label, () => imageAction({ action: "review", id: job.id, number: version.number, decision })));
    actions.append(imageButton("Minta Revisi", () => { const revisionRequest = prompt("Instruksi revisi gambar"); if (revisionRequest?.trim()) imageAction({ action: "review", id: job.id, number: version.number, decision: "revision_requested", revisionRequest }); }));
  }
  if (version.review === "revision_requested") actions.append(imageButton("Jalankan Revisi", () => imageAction({ action: "regenerate", id: job.id, number: version.number })));
  else if (job.versions.filter((item) => (item.imageIndex || 1) === imageIndex).at(-1)?.number === version.number) actions.append(imageButton("Buat Ulang", () => imageAction({ action: "regenerate", id: job.id, imageIndex })));
  card.append(actions);
  return card;
}

async function refreshImages() {
  if (imageRefreshing) return;
  imageRefreshing = true;
  try {
    const [state, content] = await Promise.all([api("/api/image-generator", undefined, true), api("/api/content-generator", undefined, true)]);
    imageState = state; contentState = content;
    const source = byId("image-source"), selected = source.value;
    source.replaceChildren(); const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = "Pilih versi konten disetujui"; source.append(placeholder);
    for (const job of content.jobs) for (const version of job.versions) if (version.review === "approved") { const option = document.createElement("option"); option.value = `${job.id}:${version.number}`; option.textContent = `${job.title} · Versi ${version.number}`; source.append(option); }
    if (selected) source.value = selected;
    const templateSelect = byId("image-template"), chosenTemplate = templateSelect.value;
    templateSelect.replaceChildren(); const noTemplate = document.createElement("option"); noTemplate.value = ""; noTemplate.textContent = "Tanpa template"; templateSelect.append(noTemplate);
    for (const template of state.templates.filter((item) => item.active)) { const option = document.createElement("option"); option.value = template.id; option.textContent = `${template.name}${template.referenceImages.length ? ` · ${template.referenceImages.length} gambar` : ""}`; templateSelect.append(option); }
    if (chosenTemplate) templateSelect.value = chosenTemplate;
    byId("image-enabled").checked = state.enabled; byId("image-timezone").value = state.timeZone;
    const queue = byId("image-queue-list"), results = byId("image-results-list"), approved = byId("approved-images-list");
    for (const target of [queue, results, approved]) target.replaceChildren();
    const statuses = { draft: "Draf", backlog: "Backlog", queued: "Terjadwal", running: "Berjalan", review: "Perlu tinjauan", failed: "Gagal" };
    for (const job of state.jobs) {
      if (["draft", "backlog", "queued", "running", "failed"].includes(job.status)) {
        const row = document.createElement("article"); row.className = "response-card";
        const heading = document.createElement("h4"); heading.className = "font-semibold"; heading.textContent = job.title;
        const done = job.itemStates?.filter((item) => item.status === "completed").length || 0, failedCount = job.itemStates?.filter((item) => item.status === "failed").length || 0;
        const detail = document.createElement("p"); detail.className = "mt-2 text-sm text-muted"; detail.textContent = `${statuses[job.status]} · ${done}/${job.count || 1} gambar selesai${failedCount ? ` · ${failedCount} gagal` : ""} · ${imageOutputLabels[job.outputType]} · ${job.ratio} · ${imageStyleLabels[job.style]} · Sumber ${job.source.contentTitle} versi ${job.source.version}${job.scheduledAt ? ` · ${new Date(job.scheduledAt).toLocaleString("id-ID", { timeZone: state.timeZone })}` : ""}`;
        row.append(heading, detail);
        if (job.error) { const failure = document.createElement("p"); failure.className = "mt-2 text-sm text-amber-400"; failure.textContent = job.error; row.append(failure); }
        const actions = document.createElement("div"); actions.className = "mt-3 flex flex-wrap gap-2";
        if (job.status !== "running") { if (failedCount) actions.append(imageButton(`Coba ulang ${failedCount} gambar gagal`, () => imageAction({ action: "retry_failed", id: job.id }))); if (job.itemStates?.some((item) => item.status === "pending")) actions.append(imageButton("Jalankan gambar tertunda", () => imageAction({ action: "run_now", id: job.id }))); actions.append(imageButton("Jadwalkan ulang", () => scheduleImage(job))); if (job.status === "queued") actions.append(imageButton("Batalkan jadwal", () => imageAction({ action: "cancel", id: job.id }))); actions.append(imageButton("Backlog", () => imageAction({ action: "backlog", id: job.id }))); }
        row.append(actions); queue.append(row);
      }
      if (job.status === "failed") { const failure = document.createElement("article"); failure.className = "response-card"; const heading = document.createElement("h4"); heading.className = "font-semibold"; heading.textContent = `${job.title} · Gagal`; const detail = document.createElement("p"); detail.className = "mt-2 text-sm text-amber-400"; detail.textContent = job.error || "Produksi gambar gagal."; failure.append(heading, detail); results.append(failure); }
      for (const version of [...job.versions].reverse()) { results.append(imageVersionCard(job, version)); if (version.review === "approved") approved.append(imageVersionCard(job, version)); }
    }
    if (!queue.childElementCount) queue.textContent = "Antrean dan backlog kosong.";
    if (!results.childElementCount) results.textContent = "Belum ada hasil gambar.";
    if (!approved.childElementCount) approved.textContent = "Belum ada gambar yang disetujui.";
    renderImageTemplates(state.templates);
  } finally { imageRefreshing = false; }
}

async function loadImageVisionModels() {
  const select = byId("template-vision-model");
  const chosen = select.value;
  try {
    const data = await api("/api/image-generator/vision-models", undefined, true);
    select.replaceChildren();
    const ids = data.ids || [], unknownIds = data.unknownIds || [];
    const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = ids.length || unknownIds.length ? "Pilih Model vision" : "Model vision tidak tersedia"; select.append(placeholder);
    for (const id of ids) { const option = document.createElement("option"); option.value = id; option.textContent = `${id} · Terverifikasi`; option.dataset.vision = "supported"; select.append(option); }
    for (const id of unknownIds) { const option = document.createElement("option"); option.value = id; option.textContent = `${id} · Perlu Uji Vision`; option.dataset.vision = "unknown"; select.append(option); }
    if (chosen && [...select.options].some((option) => option.value === chosen)) select.value = chosen;
  } catch (error) { select.replaceChildren(); const option = document.createElement("option"); option.value = ""; option.textContent = `Model vision tidak dapat dimuat: ${error.message}`; select.append(option); }
}

function updateTemplateMode() {
  const automatic = byId("template-mode").value === "automatic";
  byId("template-analysis-controls").classList.toggle("hidden", !automatic);
  if (automatic) loadImageVisionModels();
}

byId("template-test-vision").addEventListener("click", async () => {
  const model = byId("template-vision-model").value;
  if (!model) { notice("Pilih Model yang perlu diuji."); return; }
  byId("template-analysis-status").textContent = "Mengirim gambar uji lingkaran kuning untuk memeriksa pemahaman visual…";
  const result = await run(() => api("/api/image-generator/test-vision", { model }));
  if (!result?.verified) return;
  await loadImageVisionModels(); byId("template-vision-model").value = model;
  byId("template-analysis-status").textContent = result.cached ? `Kemampuan vision ${model} sudah terverifikasi untuk konfigurasi provider ini.` : `Uji berhasil: ${model} mengenali lingkaran kuning. Kemampuan vision diverifikasi dan disimpan sementara untuk konfigurasi provider ini.`;
});

function renderImageTemplates(templates) {
  const list = byId("image-template-list"); if (!list) return;
  list.replaceChildren();
  for (const template of templates) {
    const card = document.createElement("article"); card.className = "response-card image-card";
    const heading = document.createElement("h4"); heading.className = "font-semibold"; heading.textContent = `${template.name} · ${template.active ? "Aktif" : "Nonaktif"}`;
    const details = document.createElement("p"); details.className = "mt-2 text-sm text-muted"; details.textContent = `${template.description || "Tanpa deskripsi"} · ${template.referenceImages.length}/5 gambar referensi`;
    card.append(heading, details);
    const thumbs = document.createElement("div"); thumbs.className = "mt-3 flex flex-wrap gap-2";
    for (const file of template.referenceImages) { const image = document.createElement("img"); image.className = "template-thumb"; image.src = `/api/image-generator/templates/file/${encodeURIComponent(template.id)}/${encodeURIComponent(file.id)}`; image.alt = file.name; image.loading = "lazy"; image.referrerPolicy = "no-referrer"; thumbs.append(image); }
    card.append(thumbs);
    const actions = document.createElement("div"); actions.className = "mt-3 flex flex-wrap gap-2";
    actions.append(imageButton("Edit", () => editImageTemplate(template)), imageButton("Hapus", async () => { if (confirm(`Hapus Master Referensi “${template.name}”? File yang sudah dipakai pekerjaan tetap dipertahankan.`)) { await imageAction({ action: "template_delete", id: template.id }); if (byId("image-template-id").value === template.id) resetImageTemplate(); } }));
    card.append(actions); list.append(card);
  }
  if (!list.childElementCount) list.textContent = "Belum ada Master Referensi.";
}

function editImageTemplate(template) {
  byId("image-template-id").value = template.id; byId("template-name").value = template.name; byId("template-description").value = template.description;
  byId("template-colors").value = template.brandColors; byId("template-typography").value = template.typography; byId("template-style").value = template.visualStyle;
  byId("template-prompt").value = template.masterPrompt; byId("template-negative").value = template.negativeInstructions; byId("template-active").checked = template.active;
  byId("template-mode").value = template.configurationMode || "manual"; updateTemplateMode(); pendingImageAnalysis = null;
  byId("template-analysis-status").textContent = template.analysis ? `Analisis tersimpan dari ${template.analysis.model} · ${new Date(template.analysis.createdAt).toLocaleString("id-ID")}. Analisis ulang hanya berjalan saat tombol ditekan.` : "Analisis belum dijalankan.";
  byId("template-files").value = ""; const files = byId("template-current-files"); files.replaceChildren();
  for (const asset of template.referenceImages) {
    const label = document.createElement("label"); label.className = "settings-option";
    const keep = document.createElement("input"); keep.type = "checkbox"; keep.checked = true; keep.dataset.assetId = asset.id;
    const preview = document.createElement("img"); preview.className = "template-thumb"; preview.src = `/api/image-generator/templates/file/${encodeURIComponent(template.id)}/${encodeURIComponent(asset.id)}`; preview.alt = asset.name; preview.referrerPolicy = "no-referrer";
    const name = document.createElement("span"); name.textContent = `${asset.name} · pertahankan`;
    label.append(keep, preview, name); files.append(label);
  }
}

function resetImageTemplate() {
  byId("image-template-form").reset(); byId("image-template-id").value = ""; byId("template-active").checked = true; byId("template-current-files").replaceChildren(); pendingImageAnalysis = null; byId("template-analysis-status").textContent = "Analisis belum dijalankan."; updateTemplateMode();
}

byId("template-analyze").addEventListener("click", async () => {
  const templateId = byId("image-template-id").value;
  const referenceImageIds = [...byId("template-current-files").querySelectorAll("input[data-asset-id]:checked")].map((input) => input.dataset.assetId);
  const files = [...byId("template-files").files];
  if (!byId("template-vision-model").value) { notice("Pilih Model vision terverifikasi dari 9Router."); return; }
  if (byId("template-vision-model").selectedOptions[0]?.dataset.vision === "unknown") { notice("Kemampuan Model belum diketahui. Tekan Uji Vision dan tunggu verifikasi berhasil."); return; }
  if (referenceImageIds.length + files.length < 1 || referenceImageIds.length + files.length > 5) { notice("Pilih 1–5 gambar referensi untuk analisis."); return; }
  const form = new FormData(); form.append("model", byId("template-vision-model").value); if (templateId) form.append("templateId", templateId); form.append("referenceImageIds", JSON.stringify(referenceImageIds));
  for (const file of files) form.append("files", file);
  byId("template-analysis-status").textContent = "Mengirim gambar ke Model vision untuk satu kali analisis…";
  const response = await run(() => api("/api/image-generator/templates/analyze", form));
  if (!response?.result) return;
  pendingImageAnalysis = response;
  const result = response.result;
  byId("template-colors").value = result.brandColors.map((color) => `${color.name} (${color.hex}) — ${color.role}`).join("\n").slice(0, 1000);
  byId("template-typography").value = result.typography;
  byId("template-style").value = result.visualStyle;
  byId("template-prompt").value = result.masterPrompt;
  byId("template-negative").value = result.negativePrompt;
  byId("template-description").value = [byId("template-description").value, `Komposisi: ${result.layoutComposition}`, `Latar dan ilustrasi: ${result.backgroundIllustration}`].filter(Boolean).join("\n\n").slice(0, 2000);
  byId("template-mode").value = "automatic";
  updateTemplateMode();
  byId("template-analysis-status").textContent = `Hasil dari ${response.model} siap ditinjau dan diedit. ${response.usage?.totalTokens == null ? "Penggunaan token tidak tersedia." : `${response.usage.totalTokens} token tercatat.`} Belum disimpan.`;
});

async function refreshReferenceCompatibility() {
  const note = byId("image-reference-note"), template = imageState?.templates.find((item) => item.id === byId("image-template").value);
  if (byId("image-reference-mode").value !== "images") { note.textContent = template ? `Arah teks template “${template.name}” akan diterapkan; file gambar tidak dikirim ke Model.` : "Tanpa template, gambar dibuat seperti biasa."; return; }
  if (!template?.referenceImages.length) { note.textContent = "Pilih Master Referensi aktif yang memiliki gambar."; return; }
  if (!byId("image-model").value || byId("image-output").value === "Image Prompt Only") { note.textContent = "Pilih Model gambar dan jenis keluaran yang menghasilkan gambar."; return; }
  note.textContent = "Memeriksa dukungan gambar referensi Model melalui 9Router…";
  try {
    const info = await api(`/api/image-generator/model-reference?model=${encodeURIComponent(byId("image-model").value)}`, undefined, true);
    note.textContent = info.supported ? `Model mendukung gambar referensi${info.provider ? ` · provider ${info.provider}` : ""}. Semua referensi akan dilampirkan.` : "9Router tidak mengonfirmasi dukungan referensi Model ini. Pekerjaan akan ditolak jika tetap memakai mode ini.";
  } catch (error) { note.textContent = `Dukungan Model tidak dapat diverifikasi: ${error.message}`; }
}

function renderCustomImageInstructions() {
  const target = byId("image-custom-instructions"); target.replaceChildren();
  if (byId("image-generation-mode").value !== "custom") return;
  const count = Math.max(1, Math.min(10, Number(byId("image-count").value) || 1));
  for (let index = 1; index <= count; index++) { const label = document.createElement("label"); label.className = "field"; label.textContent = `Instruksi gambar ${index}`; const input = document.createElement("textarea"); input.className = "input image-textarea image-custom-instruction"; input.maxLength = 1000; input.dataset.index = String(index - 1); label.append(input); target.append(label); }
}

async function uploadTemplateFiles(id, files) {
  for (const file of files) { const form = new FormData(); form.append("id", id); form.append("file", file); await api("/api/image-generator/templates/file", form); }
}

function scheduleImage(job) {
  const value = prompt(`Waktu jadwal (${imageState.timeZone}, YYYY-MM-DD HH:mm)`, job.scheduledAt ? imageLocal(job.scheduledAt).replace("T", " ") : "");
  if (!value) return;
  try { imageAction({ action: "schedule", id: job.id, scheduledAt: imageIso(value) }); } catch (error) { notice(error.message); }
}

function imageLocal(iso) { return new Intl.DateTimeFormat("sv-SE", { timeZone: imageState.timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(" ", "T"); }

function imageIso(local) {
  const value = local.replace("T", " ").slice(0, 16);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) throw new Error("Format waktu harus YYYY-MM-DD HH:mm.");
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: imageState.timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  let guess = Date.parse(`${value}:00Z`);
  for (let i = 0; i < 3; i++) { const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value])); guess += Date.parse(`${value}:00Z`) - Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`); }
  const iso = new Date(guess).toISOString();
  if (imageLocal(iso) !== value || guess <= Date.now()) throw new Error("Pilih waktu lokal yang valid di masa depan.");
  return iso;
}

function renderTelegramSettings(data) {
  telegramDefinitions = data.definitions;
  for (const group of ["commands", "buttons", "notifications"]) {
    const target = byId(`settings-${group}`);
    target.replaceChildren();
    for (const [key, title] of data.definitions[group]) {
      const label = document.createElement("label");
      label.className = "settings-option";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "settings-toggle";
      input.dataset.group = group;
      input.dataset.key = key;
      input.checked = data.settings[group][key];
      const caption = document.createElement("span");
      caption.textContent = group === "commands" ? `/${key} · ${title}` : title;
      label.append(input, caption);
      target.append(label);
    }
  }
}

async function loadTelegramSettings() {
  renderTelegramSettings(await api("/api/telegram-settings"));
}

function applyTelegramPreset(name) {
  if (!telegramDefinitions) return;
  for (const input of byId("telegram-settings-form").querySelectorAll("input[type=checkbox]")) {
    input.checked = name === "full_control" || input.dataset.group === "notifications";
  }
}

async function start() {
  try {
    csrf = (await api("/api/me")).csrf;
    byId("login").classList.add("hidden");
    byId("app").classList.remove("hidden");
    await refresh();
    setInterval(refresh, 60000);
    setInterval(() => { if (contentPages.has(view)) refreshContent().catch((error) => notice(error.message)); }, 15000);
    setInterval(() => { if (imagePages.has(view)) refreshImages().catch((error) => notice(error.message)); }, 15000);
  } catch {
    byId("login").classList.remove("hidden");
    byId("app").classList.add("hidden");
  }
}

byId("request-code").addEventListener("click", async () => {
  try { text("login-message", (await api("/api/code", {})).message); }
  catch (error) { text("login-message", error.message); }
});
byId("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    csrf = (await api("/api/login", { code: byId("code").value })).csrf;
    await start();
  } catch (error) { text("login-message", error.message); }
});
byId("logout").addEventListener("click", async () => { await run(() => api("/api/logout", {})); location.reload(); });
for (const button of document.querySelectorAll(".nav[data-page]")) button.addEventListener("click", () => page(button.dataset.page));
byId("research-toggle").addEventListener("click", () => setResearchMenu(byId("research-toggle").getAttribute("aria-expanded") !== "true"));
byId("content-toggle").addEventListener("click", () => setContentMenu(byId("content-toggle").getAttribute("aria-expanded") !== "true"));
byId("image-toggle").addEventListener("click", () => setImageMenu(byId("image-toggle").getAttribute("aria-expanded") !== "true"));
byId("preset-notification").addEventListener("click", () => applyTelegramPreset("notification_only"));
byId("preset-full").addEventListener("click", () => applyTelegramPreset("full_control"));
byId("telegram-settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!telegramDefinitions) return;
  const settings = { version: 1, commands: {}, buttons: {}, notifications: {} };
  for (const input of byId("telegram-settings-form").querySelectorAll("input[type=checkbox]")) {
    settings[input.dataset.group][input.dataset.key] = input.checked;
  }
  const result = await run(() => api("/api/telegram-settings", settings));
  if (result?.settings) await loadTelegramSettings();
});
byId("ticket-mode").addEventListener("change", () => {
  const scheduled = byId("ticket-mode").value === "scheduled";
  byId("ticket-time-field").classList.toggle("hidden", !scheduled);
  byId("ticket-time").required = scheduled;
});
byId("research-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = byId("research-id").value;
  const idea = { title: byId("research-title").value, description: byId("research-description").value, category: byId("research-category").value,
    priority: byId("research-priority").value, targetAudience: byId("research-audience").value, customPrompt: byId("research-prompt").value,
    model: byId("research-model").value, referenceText: byId("research-reference").value, maxOutputTokens: Number(byId("research-tokens").value) };
  if (await researchAction({ action: id ? "edit" : "create", id, idea })) {
    byId("research-form").reset(); byId("research-id").value = "";
  }
});
byId("research-reset").addEventListener("click", () => { byId("research-form").reset(); byId("research-id").value = ""; });
byId("research-settings-form").addEventListener("submit", (event) => { event.preventDefault(); researchAction({ action: "settings", enabled: byId("research-enabled").checked, timeZone: byId("research-timezone").value }); });
byId("content-mode").addEventListener("change", () => {
  const scheduled = byId("content-mode").value === "scheduled";
  byId("content-schedule-wrap").classList.toggle("hidden", !scheduled);
  byId("content-scheduled-at").required = scheduled;
});
byId("content-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const [researchId, researchVersion] = byId("content-source").value.split(":");
  const mode = byId("content-mode").value;
  let scheduledAt;
  try { if (mode === "scheduled") scheduledAt = contentIso(byId("content-scheduled-at").value); }
  catch (error) { notice(error.message); return; }
  const content = { title: byId("content-title").value, format: byId("content-format").value, targetAudience: byId("content-audience").value, tone: byId("content-tone").value, instructions: byId("content-instructions").value, model: byId("content-model").value, maxOutputTokens: Number(byId("content-tokens").value) };
  const result = await run(() => api("/api/content-generator", { action: "create", researchId, researchVersion: Number(researchVersion), content, mode, scheduledAt }));
  if (result) { byId("content-form").reset(); byId("content-tone").value = "Profesional dan natural"; byId("content-tokens").value = 2048; page(mode === "run_now" ? "content-results" : "content-queue"); }
});
byId("content-settings-form").addEventListener("submit", (event) => { event.preventDefault(); contentAction({ action: "settings", enabled: byId("content-enabled").checked, timeZone: byId("content-timezone").value }); });
byId("image-mode").addEventListener("change", () => { const scheduled = byId("image-mode").value === "scheduled"; byId("image-schedule-wrap").classList.toggle("hidden", !scheduled); byId("image-scheduled-at").required = scheduled; });
byId("image-output").addEventListener("change", () => { byId("image-model").required = byId("image-output").value !== "Image Prompt Only"; });
byId("image-count").addEventListener("input", renderCustomImageInstructions);
byId("image-generation-mode").addEventListener("change", renderCustomImageInstructions);
byId("image-template").addEventListener("change", refreshReferenceCompatibility);
byId("image-reference-mode").addEventListener("change", refreshReferenceCompatibility);
byId("image-model").addEventListener("change", refreshReferenceCompatibility);
byId("image-template-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = byId("image-template-id").value;
  const referenceImageIds = [...byId("template-current-files").querySelectorAll("input[data-asset-id]:checked")].map((input) => input.dataset.assetId);
  const files = [...byId("template-files").files];
  if (referenceImageIds.length + files.length > 5) { notice("Satu Master Referensi maksimal memiliki 5 gambar."); return; }
  const template = { ...(id ? { id } : {}), name: byId("template-name").value, description: byId("template-description").value, brandColors: byId("template-colors").value, typography: byId("template-typography").value, visualStyle: byId("template-style").value, masterPrompt: byId("template-prompt").value, negativeInstructions: byId("template-negative").value, active: byId("template-active").checked, configurationMode: byId("template-mode").value, ...(pendingImageAnalysis ? { analysis: pendingImageAnalysis } : {}), referenceImageIds };
  const saved = await run(() => api("/api/image-generator", { action: "template_save", template }));
  if (!saved?.result?.id) return;
  try { await uploadTemplateFiles(saved.result.id, files); notice("Master Referensi dan gambar berhasil disimpan."); resetImageTemplate(); await refreshImages(); }
  catch (error) { notice(`Template tersimpan, tetapi unggahan gambar belum lengkap: ${error.message}`); await refreshImages(); }
});
byId("template-reset").addEventListener("click", resetImageTemplate);
byId("template-mode").addEventListener("change", updateTemplateMode);
updateTemplateMode();
byId("image-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const [contentJobId, contentVersion] = byId("image-source").value.split(":");
  const mode = byId("image-mode").value;
  let scheduledAt;
  try { if (mode === "scheduled") scheduledAt = imageIso(byId("image-scheduled-at").value); }
  catch (error) { notice(error.message); return; }
  const count = Number(byId("image-count").value);
  const customInstructions = byId("image-generation-mode").value === "custom" ? [...byId("image-custom-instructions").querySelectorAll("textarea")].map((input) => input.value) : Array.from({ length: count }, () => "");
  const image = { title: byId("image-title").value, outputType: byId("image-output").value, ratio: byId("image-ratio").value, style: byId("image-style").value, brandNotes: byId("image-brand").value, instructions: byId("image-instructions").value, model: byId("image-model").value, count, generationMode: byId("image-generation-mode").value, customInstructions, templateId: byId("image-template").value, referenceMode: byId("image-reference-mode").value };
  const result = await run(() => api("/api/image-generator", { action: "create", contentJobId, contentVersion: Number(contentVersion), image, mode, scheduledAt }));
  if (result) { byId("image-form").reset(); byId("image-count").value = "1"; byId("image-generation-mode").value = "variation"; renderCustomImageInstructions(); page(mode === "run_now" ? "image-results" : "image-queue"); }
});
byId("image-settings-form").addEventListener("submit", (event) => { event.preventDefault(); imageAction({ action: "settings", enabled: byId("image-enabled").checked, timeZone: byId("image-timezone").value }); });
for (const button of document.querySelectorAll("[data-command]")) button.addEventListener("click", () => run(() => api("/api/command", { name: button.dataset.command })));
for (const button of document.querySelectorAll("[data-callback]")) button.addEventListener("click", () => run(() => api("/api/callback", { data: button.dataset.callback })));
byId("models-button").addEventListener("click", () => run(() => api("/api/command", { name: "models" })));
byId("model-form").addEventListener("submit", (event) => { event.preventDefault(); run(() => api("/api/command", { name: "model", value: byId("model-id").value })); });
byId("revision-form").addEventListener("submit", (event) => { event.preventDefault(); run(() => api("/api/revision", { text: byId("revision-text").value })); });
byId("ticket-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  let at;
  try { if (byId("ticket-mode").value === "scheduled") at = selectedTime(); }
  catch (error) { notice(error.message); return; }
  const ticket = { repository: byId("ticket-repo").value, number: byId("ticket-number").value ? Number(byId("ticket-number").value) : undefined, title: byId("ticket-title").value, body: byId("ticket-body").value, priority: byId("ticket-priority").value, ready: byId("ticket-ready").checked, mode: byId("ticket-mode").value, at };
  const result = await run(() => api("/api/ticket", { action: ticket.number ? "edit" : "create", ticket }));
  if (!result?.confirmation) return;
  const ok = confirm(result.message + "\n\nLanjutkan menulis ke GitHub?");
  if (ok) await run(() => api("/api/ticket/confirm", { confirmation: result.confirmation }));
});
page(view);
start();

