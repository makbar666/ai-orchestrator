let csrf = "";
let view = "dashboard";
let current = null;
let telegramDefinitions = null;
const byId = (id) => document.getElementById(id);
const titles = { dashboard: "Dasbor", projects: "Proyek", tickets: "Tiket", ai: "Kontrol AI", git: "Pengelola Git", logs: "Log", "telegram-settings": "Pengaturan Telegram" };

async function api(path, data) {
  const response = await fetch(path, {
    method: data === undefined ? "GET" : "POST",
    headers: data === undefined ? {} : { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: data === undefined ? undefined : JSON.stringify(data),
    credentials: "same-origin",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Permintaan gagal.");
  return result;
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
    block.className = "rounded-2xl border border-slate-700/50 bg-slate-800/60 p-6 shadow-xl backdrop-blur-sm";
    const body = document.createElement("pre");
    body.className = "whitespace-pre-wrap break-words text-sm leading-relaxed";
    body.textContent = card.text;
    block.append(body);
    if (card.buttons?.length) {
      const actions = document.createElement("div");
      actions.className = "mt-4 flex flex-wrap gap-2";
      for (const button of card.buttons) {
        const element = document.createElement("button");
        element.className = "rounded-lg border border-slate-600 bg-slate-800/80 px-4 py-2 text-sm font-medium text-slate-200 transition-all hover:bg-slate-700 hover:border-slate-500";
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
    edit.className = "text-sm font-medium text-indigo-600";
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
    reschedule.className = "rounded-lg border border-slate-600 bg-slate-800/80 px-4 py-2 text-sm font-medium text-slate-200 transition-all hover:bg-slate-700 hover:border-slate-500";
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
    cancel.className = "rounded-lg border border-slate-600 bg-slate-800/80 px-4 py-2 text-sm font-medium text-slate-200 transition-all hover:bg-slate-700 hover:border-slate-500";
    cancel.textContent = "Batalkan jadwal";
    cancel.addEventListener("click", () => run(() => api("/api/ticket/schedule", { repository: item.repository, issue: item.number, mode: "backlog" })));
    actions.append(reschedule, cancel);
    row.append(label, actions);
    scheduleList.append(row);
  }
  if (!scheduleList.childElementCount) scheduleList.textContent = "Belum ada tiket terjadwal.";
  text("connection", "Terhubung");
}

async function refresh() {
  try { render(await api("/api/overview")); }
  catch (error) {
    text("connection", "Terputus");
    if (error.message.includes("Sesi")) location.reload();
  }
}

function page(name) {
  view = name;
  for (const section of document.querySelectorAll(".page")) section.classList.toggle("hidden", section.id !== `page-${name}`);
  for (const button of document.querySelectorAll(".nav")) button.classList.toggle("bg-indigo-50", button.dataset.page === name);
  text("page-title", titles[name]);
  byId("response").classList.add("hidden");
  if (name === "telegram-settings" && csrf) loadTelegramSettings().catch((error) => notice(error.message));
}

function renderTelegramSettings(data) {
  telegramDefinitions = data.definitions;
  for (const group of ["commands", "buttons", "notifications"]) {
    const target = byId(`settings-${group}`);
    target.replaceChildren();
    for (const [key, title] of data.definitions[group]) {
      const label = document.createElement("label");
      label.className = "flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "h-4 w-4 accent-indigo-600";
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
for (const button of document.querySelectorAll(".nav")) button.addEventListener("click", () => page(button.dataset.page));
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

