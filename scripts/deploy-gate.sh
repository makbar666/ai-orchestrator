#!/usr/bin/env bash
set -euo pipefail

[[ "${SSH_ORIGINAL_COMMAND:-}" =~ ^deploy\ ([0-9a-f]{40})$ ]] || {
  echo "Only an approved commit deployment is accepted" >&2
  exit 2
}
exec /usr/bin/sudo -n -u user /data/home/.local/bin/magetask-deploy.sh "${BASH_REMATCH[1]}"
