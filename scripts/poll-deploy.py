#!/usr/bin/env python3
"""Pull only a reviewed, successful MageTask deployment marker from GitHub."""

import json
import fcntl
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


REPOSITORY = "makbar666/ai-orchestrator"
REPOSITORY_ID = 1475392057
API = f"https://api.github.com/repos/{REPOSITORY}"
TOKEN_FILE = Path("/data/home/.config/magetask/github-read-token")
CURRENT = Path("/data/home/magetask-current")
RELEASES = Path("/data/home/magetask-releases")
LAST_ATTEMPT = Path("/data/home/.magetask-last-deploy-attempt")
POLL_LOCK = Path("/data/home/.magetask-poll-deploy.lock")
DEPLOY = "/data/home/.local/bin/magetask-deploy.sh"
SHA = re.compile(r"^[0-9a-f]{40}$")


def api(path: str, token: str) -> dict:
    request = urllib.request.Request(
        API + path,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "MageTask-pull-deploy",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.load(response)


def token() -> str:
    info = TOKEN_FILE.lstat()
    if not TOKEN_FILE.is_file() or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise RuntimeError("GitHub read token permissions are invalid")
    value = TOKEN_FILE.read_text(encoding="utf-8").strip()
    if not value:
        raise RuntimeError("GitHub read token is empty")
    return value


def main() -> None:
    credential = token()
    repository = api("", credential)
    if (
        repository.get("id") != REPOSITORY_ID
        or repository.get("full_name") != REPOSITORY
        or repository.get("default_branch") != "main"
        or repository.get("fork")
    ):
        raise RuntimeError("Trusted Repository verification failed")

    branch = api("/branches/main", credential)
    sha = (branch.get("commit") or {}).get("sha", "")
    if not branch.get("protected") or not SHA.fullmatch(sha):
        raise RuntimeError("Protected main Branch verification failed")
    if CURRENT.is_symlink() and CURRENT.resolve() == RELEASES / sha:
        return

    query = urllib.parse.urlencode({"branch": "main", "head_sha": sha, "status": "success", "per_page": 10})
    runs = api(f"/actions/workflows/deploy.yml/runs?{query}", credential).get("workflow_runs", [])
    for run in runs:
        run_id = run.get("id")
        attempt = run.get("run_attempt")
        if not isinstance(run_id, int) or not isinstance(attempt, int):
            continue
        if (
            run.get("head_sha") != sha
            or run.get("head_branch") != "main"
            or run.get("status") != "completed"
            or run.get("conclusion") != "success"
            or run.get("path") != ".github/workflows/deploy.yml"
            or run.get("event") not in ("push", "workflow_dispatch")
            or (run.get("repository") or {}).get("id") != REPOSITORY_ID
            or (run.get("head_repository") or {}).get("id") != REPOSITORY_ID
        ):
            continue

        name = f"approved-{sha}-{run_id}-{attempt}"
        artifacts = api(f"/actions/runs/{run_id}/artifacts?per_page=100", credential).get("artifacts", [])
        if not any(
            artifact.get("name") == name
            and artifact.get("expired") is False
            and artifact.get("size_in_bytes", 0) > 0
            and (artifact.get("workflow_run") or {}).get("id") == run_id
            and (artifact.get("workflow_run") or {}).get("head_sha") == sha
            for artifact in artifacts
        ):
            continue

        marker = f"{run_id}:{attempt}:{sha}"
        if LAST_ATTEMPT.exists() and LAST_ATTEMPT.read_text(encoding="ascii").strip() == marker:
            return
        temporary = LAST_ATTEMPT.with_name(LAST_ATTEMPT.name + f".{os.getpid()}")
        temporary.write_text(marker + "\n", encoding="ascii")
        temporary.chmod(0o600)
        os.replace(temporary, LAST_ATTEMPT)
        result = subprocess.run([DEPLOY, sha], check=False)
        if result.returncode == 75:
            LAST_ATTEMPT.unlink(missing_ok=True)
        elif result.returncode:
            raise RuntimeError(f"Deployment failed with exit code {result.returncode}; automatic retry paused")
        return


if __name__ == "__main__":
    try:
        with POLL_LOCK.open("w") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                sys.exit(0)
            main()
    except (OSError, ValueError, RuntimeError, urllib.error.URLError) as error:
        print(f"MageTask pull deployment: {error}", file=sys.stderr)
        sys.exit(1)
