import { test, expect } from "bun:test";
import { newsDefaults, validateNewsConfig } from "./news-config";
import { nextNewsSchedule } from "./news-store";
import { runNews } from "./news-runner";
import { plain } from "./news-feeds";

test("mode validation keeps legacy settings on GitHub and enforces source interval", () => {
  const { executionMode: _mode, ...legacy } = newsDefaults;
  expect(validateNewsConfig(legacy).executionMode).toBe("github");
  expect(() => validateNewsConfig({ ...newsDefaults, intervalMinutes: 5 })).toThrow();
  expect(() => validateNewsConfig({ ...newsDefaults, executionMode: "local", intervalMinutes: 1 })).toThrow();
  expect(validateNewsConfig({ ...newsDefaults, executionMode: "local", intervalMinutes: 1, sources: newsDefaults.sources.slice(0, 1) }).intervalMinutes).toBe(1);
});

test("schedule estimation follows cron slots and exposes overdue times", () => {
  expect(nextNewsSchedule("2026-12-02T08:37:05.000Z", 30, "github")).toBe("2026-12-02T09:17:00.000Z");
  expect(nextNewsSchedule("2026-12-02T08:37:05.000Z", 60, "github")).toBe("2026-12-02T09:47:00.000Z");
  expect(nextNewsSchedule("2026-12-02T08:37:05.000Z", 5, "local")).toBe("2026-12-02T08:42:05.000Z");
});

test("preview text removes escaped RSS markup", () => {
  expect(plain("&lt;ol&gt;&lt;li&gt;Hello&lt;/li&gt;&lt;/ol&gt;", 100)).toBe("Hello");
});

test("local preview, delivery toggle, and deduplication", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.NEWS_GITHUB_TOKEN;
  const originalBot = process.env.TELEGRAM_BOT_TOKEN;
  const originalAdmin = process.env.TELEGRAM_ADMIN_ID;
  let config = { ...newsDefaults, enabled: true, telegram: false, executionMode: "local" as const, sources: newsDefaults.sources.slice(0, 1) };
  let state = { version: 1, seen: {} as Record<string, number>, history: [] as any[], preview: [] as any[], lastExecution: undefined as string | undefined };
  let deliveries = 0;
  const pubDate = new Date(Date.now() - 60000).toUTCString();
  const xml = `<rss><channel><item><title>Test berita</title><description>Ringkasan</description><link>https://example.com/story</link><pubDate>${pubDate}</pubDate></item></channel></rss>`;
  process.env.NEWS_GITHUB_TOKEN = "test-token";
  process.env.TELEGRAM_BOT_TOKEN = "123:validtoken";
  process.env.TELEGRAM_ADMIN_ID = "12345";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/actions/variables/NEWS_MONITOR_CONFIG")) return Response.json({ value: JSON.stringify(config) });
    if (url.endsWith("/actions/variables/NEWS_MONITOR_STATE")) {
      if (init?.method === "PATCH") state = JSON.parse(JSON.parse(String(init.body)).value);
      return Response.json({ value: JSON.stringify(state) });
    }
    if (url.includes("api.telegram.org")) { deliveries++; return Response.json({ ok: true, result: { message_id: 77 } }); }
    throw new Error(`Unexpected request: ${url}`);
  }) as typeof fetch;
  try {
    await runNews("preview", async () => xml, "local");
    expect(deliveries).toBe(0);
    expect(Object.keys(state.seen)).toHaveLength(0);
    await runNews("fetch", async () => xml, "local");
    expect(state.history.at(-1)?.status).toBe("delivery_off");
    config = { ...config, telegram: true };
    await runNews("fetch", async () => xml, "local");
    expect(deliveries).toBe(1);
    expect(state.history.at(-1)?.status).toBe("delivered");
    await runNews("fetch", async () => xml, "local");
    expect(deliveries).toBe(1);
    expect(state.history.at(-1)?.status).toBe("no_new_articles");
    config = { ...config, enabled: false };
    await runNews("fetch", async () => xml, "local");
    expect(deliveries).toBe(1);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of [["NEWS_GITHUB_TOKEN", originalToken], ["TELEGRAM_BOT_TOKEN", originalBot], ["TELEGRAM_ADMIN_ID", originalAdmin]] as [string, string | undefined][]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
