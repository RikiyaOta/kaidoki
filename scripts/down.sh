#!/usr/bin/env bash
# compose を停止する。--vm を付けると kaidoki VM も停止する。
source "$(dirname "$0")/lib.sh"

if vm_running; then
  compose down
  if [[ "${1:-}" == "--vm" ]]; then
    log "colima プロファイル '$PROFILE' を停止します"
    colima stop -p "$PROFILE"
  fi
else
  log "colima プロファイル '$PROFILE' は停止中"
fi
