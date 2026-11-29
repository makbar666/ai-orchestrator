export function redact(value: unknown): string {
  let text = String(value);
  for (const name of ["GITHUB_TOKEN", "TELEGRAM_BOT_TOKEN", "NINE_ROUTER_API_KEY"]) {
    const secret = process.env[name]?.trim();
    if (secret) text = text.replaceAll(secret, "[REDACTED]");
  }
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, " ");
}
