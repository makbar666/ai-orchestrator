import hashlib
import json
import os
import stat
import subprocess
import sys
from datetime import datetime, timezone


def emit(label, **fields):
    print(f"[diagnostic {label}] " + json.dumps(fields, sort_keys=True), flush=True)


def inspect_config():
    path = os.environ.get("OPENCODE_CONFIG", "")
    result = {"path": path, "exists": os.path.isfile(path), "readable": False,
              "credentials_directory_set": bool(os.environ.get("CREDENTIALS_DIRECTORY"))}
    try:
        file_stat = os.stat(path)
        result.update(owner_uid=file_stat.st_uid, owner_gid=file_stat.st_gid,
                      mode=oct(stat.S_IMODE(file_stat.st_mode)), size=file_stat.st_size,
                      writable=os.access(path, os.W_OK))
        with open(path, encoding="utf-8") as config_file:
            data = config_file.read()
        result["readable"] = True
    except OSError as error:
        result["open_errno"] = error.errno
        return result
    try:
        parsed = json.loads(data)
        provider = parsed.get("provider", {})
        router = provider.get("nine-router", {})
        auth = router.get("options", {}).get("apiKey", "")
        credential_path = auth[6:-1] if auth.startswith("{file:") and auth.endswith("}") else ""
        result.update(valid_json=True, fingerprint=hashlib.sha256(data.encode()).hexdigest(),
                      providers=sorted(provider), models=sorted(router.get("models", {})),
                      selected=parsed.get("model"), sdk=router.get("npm"),
                      auth_configured=bool(auth), credential_present=bool(credential_path and os.path.isfile(credential_path)))
    except (OSError, ValueError, TypeError):
        result["valid_json"] = False
    return result


emit("identity", time=datetime.now(timezone.utc).isoformat(), pid=os.getpid(), uid=os.geteuid(),
     gid=os.getegid(), cwd=os.getcwd(), invocation=os.environ.get("INVOCATION_ID", ""),
     executable="/runtime/opencode", home=os.environ.get("HOME", ""),
     xdg_config=os.environ.get("XDG_CONFIG_HOME", ""), xdg_data=os.environ.get("XDG_DATA_HOME", ""),
     xdg_cache=os.environ.get("XDG_CACHE_HOME", ""), config_content_set=bool(os.environ.get("OPENCODE_CONFIG_CONTENT")),
     gateway_key_env_set=bool(os.environ.get("NINE_ROUTER_API_KEY")),
     gateway_url_env_set=bool(os.environ.get("NINE_ROUTER_BASE_URL")))
emit("generated_config_before", **inspect_config())
credential_dir = os.environ.get("CREDENTIALS_DIRECTORY", "")
task_path = os.path.join(credential_dir, "task") if credential_dir else ""
emit("task_credential", exists=bool(task_path and os.path.isfile(task_path)),
     readable=bool(task_path and os.access(task_path, os.R_OK)),
     writable=bool(task_path and os.access(task_path, os.W_OK)))
version = subprocess.run(["/runtime/opencode", "--version"], capture_output=True, text=True, timeout=15)
emit("opencode_version", exit_code=version.returncode, version=version.stdout.strip() if version.returncode == 0 else "unavailable")
args = ["/runtime/opencode", "models", "nine-router"]
emit("discovery_start", time=datetime.now(timezone.utc).isoformat(), argv=args)
child = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
stdout, stderr = child.communicate()
emit("discovery_finish", time=datetime.now(timezone.utc).isoformat(), pid=child.pid, exit_code=child.returncode)
for line in stdout.splitlines():
    print(line, flush=True)
for line in stderr.splitlines():
    print(line, file=sys.stderr, flush=True)
emit("generated_config_after", **inspect_config())
try:
    effective = subprocess.run(["/runtime/opencode", "debug", "config"], capture_output=True, text=True, timeout=30)
except subprocess.TimeoutExpired:
    emit("effective_config", timeout=True)
    sys.exit(child.returncode)
try:
    parsed = json.loads(effective.stdout)
    providers = parsed.get("provider", {})
    router = providers.get("nine-router", {})
    emit("effective_config", exit_code=effective.returncode, parsed=True,
         providers=sorted(providers), models=sorted(router.get("models", {})),
         selected=parsed.get("model"), router_present="nine-router" in providers)
except (ValueError, TypeError):
    emit("effective_config", exit_code=effective.returncode, parsed=False)
sys.exit(child.returncode)
