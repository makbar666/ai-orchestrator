import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { resolve4, resolve6 } from "node:dns/promises";
import { createHash } from "node:crypto";
import type { AIConfig } from "./config";
import { changedFiles, processEnv, runProcess } from "./workspace";

export async function runSystemdSandbox(config: AIConfig, bin: string, workspace: string, model: string, provider: any, prompt: string, signal: AbortSignal, log: (chunk: string) => void, beforeRun: () => Promise<void>) {
  if (process.platform !== "linux" || process.getuid?.() === 0) throw new Error("Systemd execution requires a non-root controller and a verified system sandbox.");
  if (!Bun.which("systemd-run") || !Bun.which("sudo")) throw new Error("Systemd system manager and authorized sudo access are required.");
  const gateway = new URL(config.baseUrl);
  const ips = [...await resolve4(gateway.hostname).catch(() => []), ...await resolve6(gateway.hostname).catch(() => [])];
  if (!ips.length || ips.some((ip) => /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd]|fe80)/i.test(ip))) {
    throw new Error("Systemd gateway must resolve to public addresses; host/private service access is refused.");
  }
  const stage = await mkdtemp(resolve(config.workspaceRoot, ".systemd-execution-"));
  const root = join(stage, "root");
  const unit = `ai-orchestrator-${crypto.randomUUID().replaceAll("-", "")}`;
  const diagnostics = process.env.AI_RUNTIME_DIAGNOSTICS === "true";
  const originalModes = new Map<string, number>();
  const stop = async () => { await runProcess(["sudo", "-n", "systemctl", "stop", `${unit}.service`], { timeoutMs: 15_000 }); };
  let stopRequest: Promise<unknown> | undefined;
  const abort = () => { stopRequest = stop().catch(() => {}); };
  try {
    if (diagnostics) log(`[config] runtime directory created; execution ID=${unit}; unit=${unit}.service`);
    await mkdir(join(root, "etc"), { recursive: true });
    await chmod(root, 0o755);
    await chmod(join(root, "etc"), 0o755);
    await mkdir(join(stage, "git-mask"), { mode: 0o755 });
    await writeFile(join(root, "etc/hosts"), `127.0.0.1 localhost\n${ips.map((ip) => `${ip} ${gateway.hostname}`).join("\n")}\n`, { mode: 0o644 });
    await writeFile(join(root, "etc/nsswitch.conf"), "hosts: files\n", { mode: 0o644 });
    await chmod(join(root, "etc/hosts"), 0o644);
    await chmod(join(root, "etc/nsswitch.conf"), 0o644);
    await writeFile(join(stage, "nine-router"), config.apiKey, { mode: 0o600 });
    provider.provider["nine-router"].options.apiKey = `{file:/run/credentials/${unit}.service/nine-router}`;
    await writeFile(join(stage, "opencode.json"), JSON.stringify(provider), { mode: 0o600 });
    if (diagnostics) {
      log(`[config] provider configuration written; fingerprint=${createHash("sha256").update(JSON.stringify(provider)).digest("hex")}`);
    }
    await writeFile(join(stage, "task.txt"), prompt, { mode: 0o600 });
    // Only the bound clone is writable by the dynamic UID; its parent stays private.
    async function allowClone(path: string) {
      const stat = await Bun.file(path).stat();
      originalModes.set(path, stat.mode & 0o777);
      await chmod(path, (stat.mode & 0o777) | (stat.isDirectory() ? 0o777 : 0o666));
      if (stat.isDirectory()) for (const entry of await readdir(path, { withFileTypes: true })) {
        if (entry.name === ".git") continue;
        if (entry.isSymbolicLink()) throw new Error("Workspace symlinks are forbidden.");
        await allowClone(join(path, entry.name));
      }
    }
    await allowClone(workspace);
    const properties = [
      "DynamicUser=yes", `RootDirectory=${root}`, "WorkingDirectory=/workspace", "MountAPIVFS=yes",
      "ProtectProc=invisible", "ProcSubset=pid", "NoNewPrivileges=yes", "CapabilityBoundingSet=",
      "PrivateDevices=yes", "ProtectSystem=strict", "RestrictSUIDSGID=yes", "RestrictNamespaces=yes",
      "PrivateNetwork=no", "IPAddressDeny=any", `IPAddressAllow=${ips.join(" ")}`, "RestrictAddressFamilies=AF_INET AF_INET6",
      "BindReadOnlyPaths=/usr", "BindReadOnlyPaths=/lib", "BindReadOnlyPaths=/lib64", "BindReadOnlyPaths=/bin",
      `BindReadOnlyPaths=${bin}:/runtime/opencode`,
      ...(diagnostics ? [`BindReadOnlyPaths=${resolve(import.meta.dir, "model-discovery-diagnostic.py")}:/runtime/model-discovery-diagnostic.py`] : []),
      "BindReadOnlyPaths=/etc/ssl/certs",
      `BindPaths=${workspace}:/workspace`, `BindReadOnlyPaths=${stage}/git-mask:/workspace/.git`,
      "TemporaryFileSystem=/home/agent:mode=1777", "TemporaryFileSystem=/tmp:mode=1777",
      "ReadWritePaths=/workspace", "ReadWritePaths=/home/agent", "ReadWritePaths=/tmp",
      "InaccessiblePaths=/sys", "InaccessiblePaths=/root", "InaccessiblePaths=/run", "InaccessiblePaths=/usr/local",
      `LoadCredential=nine-router:${stage}/nine-router`, `LoadCredential=opencode-config:${stage}/opencode.json`,
      `LoadCredential=task:${stage}/task.txt`,
      "UMask=0022", "KillMode=control-group", "TimeoutStopSec=5",
      "Environment=HOME=/home/agent", `Environment=OPENCODE_CONFIG=/run/credentials/${unit}.service/opencode-config`,
      "Environment=OPENCODE_DISABLE_AUTOUPDATE=true", "Environment=OPENCODE_DISABLE_PROJECT_CONFIG=true",
      "Environment=OPENCODE_DISABLE_EXTERNAL_SKILLS=true", "Environment=OPENCODE_DISABLE_DEFAULT_PLUGINS=true",
      "Environment=OPENCODE_DISABLE_MODELS_FETCH=true", "Environment=OPENCODE_DISABLE_LSP_DOWNLOAD=true", "Environment=OPENCODE_PURE=true",
      "UnsetEnvironment=GITHUB_TOKEN GITHUB_WRITE_TOKEN TELEGRAM_BOT_TOKEN HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy",
    ];
    const command = ["sudo", "-n", "systemd-run", "--wait", "--pipe", "--collect", `--unit=${unit}`, ...properties.flatMap((property) => ["-p", property])];
    if (diagnostics) log("[config] configuration ready; diagnostic script bound read-only");
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) throw new Error("Execution stopped.");
    log(`[sandbox] verifying systemd isolation startup in ${unit}.service (version only)`);
    const version = await runProcess([...command, "/runtime/opencode", "--version"], { env: processEnv(), signal, timeoutMs: 30_000, log: (line, stream) => log(`[sandbox version ${stream}] ${line}`) });
    log(`[sandbox] version process exit code=${version.code}`);
    if (version.code !== 0 || !version.output.split("\n").some((line) => line.trim() === "1.19.6")) throw new Error("Systemd OpenCode sandbox startup failed; inspect /logs.");
    log(`[provider] Provider ID: nine-router`);
    log(`[model] Gateway model ID: ${model}`);
    log(`[model] OpenCode selector: nine-router/${model}`);
    log("[config] Trusted configuration source: systemd credential opencode-config");
    log("[model] Model discovery inside sandbox");
    if (diagnostics) log(`[sandbox] model discovery process started; command=${diagnostics ? "/usr/bin/python3 /runtime/model-discovery-diagnostic.py" : "/runtime/opencode models nine-router"}`);
    const discovery = await runProcess([...command, ...(diagnostics ? ["/usr/bin/python3", "/runtime/model-discovery-diagnostic.py"] : ["/runtime/opencode", "models", "nine-router"])], {
      env: processEnv(), signal, timeoutMs: 60_000,
      log: (line, stream) => log(`[model discovery ${stream}] ${line}`),
    });
    if (diagnostics) log(`[sandbox] model discovery process finished; exit code=${discovery.code}`);
    const selector = `nine-router/${model}`;
    const resolved = discovery.code === 0 && discovery.output.split("\n").some((line) => line.trim() === selector);
    log(`[model] Model resolution result: ${resolved ? "found" : "missing"}; process exit code=${discovery.code}`);
    if (!resolved) throw new Error("Selected OpenCode model is unavailable inside the systemd sandbox. No coding was started.");
    log("[inference] Minimal OpenCode inference inside sandbox");
    const inference = await runProcess([...command, "/runtime/opencode", "run", "--format", "json", "--model", selector, "--agent", "build", "--", "Reply with exactly: MODEL_PROBE_OK. Do not use tools or change files."], {
      env: processEnv(), signal, timeoutMs: 90_000,
      log: (line, stream) => log(`[inference ${stream}] ${line}`),
    });
    log(`[inference] Process exit code=${inference.code}`);
    const changed = await changedFiles(workspace);
    if (changed.length) throw new Error("Inference probe changed workspace files. No coding was started.");
    const events = inference.output.split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
    const answered = events.some((event) => event.type === "text" && event.part?.text?.trim() === "MODEL_PROBE_OK");
    if (inference.code !== 0 || !answered || events.some((event) => event.type === "error")) throw new Error("OpenCode inference probe failed. No coding was started.");
    log("[inference] Real model response received; workspace unchanged");
    await beforeRun();
    if (signal.aborted) throw new Error("Execution stopped.");
    log(`[coding] OpenCode coding execution started; model=${model}; unit=${unit}.service`);
    return await runProcess([...command, "/runtime/opencode", "run", "--format", "json", "--model", `nine-router/${model}`, "--agent", "build", "--file", `/run/credentials/${unit}.service/task`, "--", "Implement the administrator-confirmed task in the attached file. Its safety rules remain mandatory."], {
      env: processEnv(), signal, timeoutMs: config.timeoutMs, log: (line, stream) => log(`[coding ${stream}] ${line}`),
    });
  } finally {
    if (diagnostics) log("[config] cleanup started");
    signal.removeEventListener("abort", abort);
    await stopRequest;
    await stop().catch(() => {});
    for (const [path, mode] of originalModes) await chmod(path, mode).catch(() => {});
    await rm(join(stage, "nine-router"), { force: true });
    await rm(join(stage, "opencode.json"), { force: true });
    await rm(join(stage, "task.txt"), { force: true });
    // systemd may leave root-owned empty mountpoints; never turn cleanup into task failure.
    await rm(stage, { recursive: true, force: true }).catch(() => {
      console.warn("[WARN] Sandbox metadata retained for administrator cleanup; gateway credential removed.");
    });
    if (diagnostics) log("[config] cleanup completed; credential and configuration files removed");
  }
}
