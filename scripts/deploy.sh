#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

sha=${1:-}
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "Invalid commit SHA" >&2; exit 2; }

repo=https://github.com/makbar666/ai-orchestrator.git
home=/data/home
releases=$home/magetask-releases
current=$home/magetask-current
legacy=$home/ai-orchestrator-web-20261129
workspace=/srv/ai-orchestrator-phase3-approved-1795869357575/workspaces
unit=$home/.config/systemd/user/magetask.service
gate=$workspace/.automation/deployment.lock
stage=$releases/.stage-$sha-$$
release=$releases/$sha
unit_backup=$home/.magetask-unit-before-$sha
activated=0
gate_held=0
previous=

mkdir -p "$releases"
exec 9>"$home/.magetask-deploy.lock"
flock -n 9 || { echo "Another deployment is running" >&2; exit 75; }
mkdir -m 700 "$gate" || { echo "Deployment gate is already held" >&2; exit 75; }
gate_held=1

notify() {
  local source=${previous:-$legacy}
  [[ -f "$source/.env" && -f "$release/scripts/notify-deploy.ts" ]] || return 0
  (cd "$source" && DEPLOY_MESSAGE="$1" /usr/local/bin/bun "$release/scripts/notify-deploy.ts") >/dev/null 2>&1 || true
}

build_release() {
  local path=$1
  (cd "$path" && /usr/local/bin/bun install --frozen-lockfile && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/tsc --noEmit -p tsconfig.frontend.json && /usr/local/bin/bun run build:frontend)
  [[ -f "$path/dist/index.html" && -d "$path/dist/assets" ]] || { echo "React production assets are missing" >&2; exit 1; }
}

cleanup() {
  local code=$?
  trap - EXIT
  set +e
  if (( code != 0 && activated == 1 )); then
    if [[ -n "$previous" ]]; then
      ln -s "$previous" "$current.rollback.$$"
      mv -Tf "$current.rollback.$$" "$current"
    fi
    cp -p "$unit_backup" "$unit"
    systemctl --user daemon-reload
    systemctl --user restart magetask.service || true
    notify "Deployment MageTask $sha gagal; versi sebelumnya dipulihkan."
  fi
  if (( gate_held == 1 )); then rmdir "$gate" || true; fi
  if [[ -d "$stage" ]]; then rm -rf -- "$stage"; fi
  exit "$code"
}
trap cleanup EXIT

remote=$(git ls-remote --exit-code "$repo" refs/heads/main | awk '{print $1}')
[[ "$remote" == "$sha" ]] || { echo "Commit is not the current main HEAD" >&2; exit 1; }
if [[ -L "$current" ]]; then
  previous=$(readlink -f "$current")
else
  previous=$legacy
fi
[[ -f "$previous/.env" && ! -L "$previous/.env" ]] || { echo "Production configuration is unavailable" >&2; exit 1; }
[[ -f "$unit" ]] || { echo "Production service unit is unavailable" >&2; exit 1; }
[[ -d "$workspace/.automation" ]] || { echo "Automation state is unavailable" >&2; exit 1; }

# The gate prevents new reservations. Recheck after in-flight writes settle.
sleep 2
python3 - "$workspace/.automation/state.json" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as file:
    state = json.load(file)
if (state.get("pending") or {}).get("status") == "running":
    print("AI execution is active; deployment blocked", file=sys.stderr)
    raise SystemExit(75)
PY
if pgrep -x opencode >/dev/null; then echo "OpenCode is active; deployment blocked" >&2; exit 75; fi

if [[ ! -d "$release" ]]; then
  git clone --quiet --depth 1 --branch main "$repo" "$stage"
  [[ "$(git -C "$stage" rev-parse HEAD)" == "$sha" ]] || { echo "Fetched commit changed" >&2; exit 1; }
  [[ ! -e "$stage/.env" && -f "$stage/bun.lock" && -f "$stage/scripts/deploy.sh" ]] || { echo "Release contents are invalid" >&2; exit 1; }
  build_release "$stage"
  install -m 600 "$previous/.env" "$stage/.env"
  python3 - "$stage/.env" "$workspace" <<'PY'
import sys
values = [line.partition("=")[2].strip() for line in open(sys.argv[1], encoding="utf-8") if line.startswith("WORKSPACE_ROOT=")]
if not values or values[-1] != sys.argv[2]:
    raise SystemExit("Production workspace path changed; deployment blocked")
PY
  mv "$stage" "$release"
else
  [[ "$(git -C "$release" rev-parse HEAD)" == "$sha" ]] || { echo "Existing release has a different commit" >&2; exit 1; }
  if [[ ! -f "$release/dist/index.html" || ! -d "$release/dist/assets" ]]; then
    build_release "$release"
  fi
fi

[[ -f "$release/dist/index.html" && -d "$release/dist/assets" ]] || { echo "React production assets are missing" >&2; exit 1; }

[[ "$(sed -n 's/^WorkingDirectory=//p' "$release/deploy/magetask.service")" == "$current" ]] || { echo "Service path is not the release link" >&2; exit 1; }
cp -p "$unit" "$unit_backup"
ln -s "$release" "$current.next.$$"
mv -Tf "$current.next.$$" "$current"
activated=1
install -m 600 "$release/deploy/magetask.service" "$unit"
systemctl --user daemon-reload
systemctl --user restart magetask.service
sleep 5
systemctl --user is-active --quiet magetask.service
[[ "$(curl -fsS -o /dev/null -w '%{http_code}' http://127.0.0.1:17834/)" == 200 ]]
[[ "$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:17834/api/overview)" == 401 ]]
python3 - "$workspace/.automation/state.json" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as file:
    state = json.load(file)
if (state.get("pending") or {}).get("status") == "running":
    print("AI execution became active", file=sys.stderr)
    raise SystemExit(75)
PY
notify "MageTask berhasil dideploy dari Commit $sha. Scheduler dijeda; tinjau perubahan melalui dashboard atau Telegram."
echo "Deployed $sha"
