export interface Config {
  token: string;
  repos: string[];
  readyLabel: string;
}

export function loadAIConfig() {
  const base = process.env.NINE_ROUTER_BASE_URL?.trim();
  const apiKey = process.env.NINE_ROUTER_API_KEY?.trim();
  if (!base || !apiKey) throw new Error("Configure NINE_ROUTER_BASE_URL and NINE_ROUTER_API_KEY in .env.");
  let url: URL;
  try { url = new URL(base); } catch { throw new Error("Invalid NINE_ROUTER_BASE_URL."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("9Router URL must be HTTP(S), without credentials, query, or fragment.");
  }
  const timeout = Number(process.env.AI_EXECUTION_TIMEOUT_MINUTES ?? "30");
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 1440) throw new Error("AI_EXECUTION_TIMEOUT_MINUTES must be between 0 and 1440.");
  const sandbox = process.env.AI_SANDBOX?.trim() || "bubblewrap";
  if (!["bubblewrap", "systemd"].includes(sandbox)) throw new Error("AI_SANDBOX must be bubblewrap or systemd.");
  return {
    baseUrl: url.href.replace(/\/+$/, ""), apiKey,
    defaultModel: process.env.NINE_ROUTER_DEFAULT_MODEL?.trim() || "",
    bin: process.env.OPENCODE_BIN?.trim() || "opencode",
    workspaceRoot: process.env.WORKSPACE_ROOT?.trim() || "./workspaces",
    timeoutMs: timeout * 60_000, sandbox,
  };
}

export type AIConfig = ReturnType<typeof loadAIConfig>;

export function loadTelegramConfig(): { botToken: string; adminId: number } {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken || !/^\d+:[A-Za-z0-9_-]+$/.test(botToken)) {
    throw new Error("Configure a valid TELEGRAM_BOT_TOKEN in .env.");
  }
  const rawId = process.env.TELEGRAM_ADMIN_ID?.trim() ?? "";
  const adminId = Number(rawId);
  if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(adminId) || adminId <= 0) {
    throw new Error("TELEGRAM_ADMIN_ID must be a positive numeric Telegram user ID.");
  }
  return { botToken, adminId };
}

export function loadConfig(): Config {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) throw new Error("Missing GITHUB_TOKEN. Copy .env.example to .env and configure a GitHub token with read access.");
  const repos = [...new Set((process.env.GITHUB_REPOS ?? "").split(",").map((repo) => repo.trim()).filter(Boolean))];
  if (repos.some((repo) => !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))) {
    throw new Error("GITHUB_REPOS must be a comma-separated list of owner/repository names.");
  }
  return { token, repos, readyLabel: process.env.GITHUB_READY_LABEL?.trim() || "ready" };
}
