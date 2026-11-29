import { createHash } from "node:crypto";
import { mkdir, lstat, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTelegramConfig } from "./config";

async function main() {
  if (process.platform !== "linux") {
    await import("./telegram");
    return;
  }
  const { botToken } = loadTelegramConfig();
  const flock = Bun.which("flock");
  if (!flock) throw new Error("Install util-linux (flock) before starting the Telegram bot on Linux.");
  process.umask(0o077);
  const directory = join(tmpdir(), `ai-orchestrator-polling-${process.getuid!()}`);
  await mkdir(directory, { mode: 0o700, recursive: true });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid!() || (stat.mode & 0o077) !== 0) {
    throw new Error("Polling lock directory must be private and owned by the service user.");
  }
  const fingerprint = createHash("sha256").update(botToken).digest("hex");
  const lock = join(directory, `${fingerprint}.lock`);
  const file = await open(lock, "a", 0o600);
  await file.close();
  const lockStat = await lstat(lock);
  if (!lockStat.isFile() || lockStat.isSymbolicLink() || lockStat.uid !== process.getuid!() || (lockStat.mode & 0o077) !== 0) {
    throw new Error("Polling lock file must be private and owned by the service user.");
  }
  // The kernel releases flock after exit/crash; keep the lock file in place.
  const child = Bun.spawn([flock, "--exclusive", "--nonblock", "--conflict-exit-code", "73", "--no-fork", lock, process.execPath, join(import.meta.dir, "telegram.ts")], {
    stdin: "inherit", stdout: "inherit", stderr: "inherit", env: { ...process.env, AI_ORCHESTRATOR_POLLING_LOCK: "held" },
  });
  const interrupt = () => { child.kill("SIGINT"); };
  const terminate = () => { child.kill("SIGTERM"); };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  try {
    const code = await child.exited;
    if (code === 73) console.error("[ERROR] This Telegram bot already has a polling instance for this Linux service user. Stop it before starting another.");
    process.exitCode = code;
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", terminate);
  }
}

main().catch((error: unknown) => {
  console.error(`[ERROR] ${error instanceof Error ? error.message : "Telegram launcher failed."}`);
  process.exitCode = 1;
});
