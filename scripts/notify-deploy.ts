import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

try {
  const path = resolve(process.env.WORKSPACE_ROOT?.trim() || "./workspaces", ".automation", "telegram-settings.json");
  const settings = JSON.parse(await readFile(path, "utf8"));
  if (settings?.version === 1 && settings.notifications?.deployment === false) process.exit(0);
} catch { /* Existing default sends deployment notifications. */ }

const message = process.env.DEPLOY_MESSAGE?.trim();
const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
const chatId = process.env.TELEGRAM_ADMIN_ID?.trim();
if (!message || !token || !chatId) process.exit(1);
for (let attempt = 0; attempt < 3; attempt++) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: message, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) process.exit(0);
  } catch { /* Retry without logging credentials. */ }
  await Bun.sleep(1000);
}
process.exit(1);
