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
