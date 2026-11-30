#!/usr/bin/env bash
# ホストから、scheduler コンテナの中でパイプラインを1回実行する（cron と同じスクリプト）
source "$(dirname "$0")/lib.sh"

if ! vm_running; then
  log "kaidoki VM が停止中です。先に mise run up を実行してください"
  exit 1
fi
require_vm_sees_repo
compose exec -T scheduler bash "${ROOT}/scripts/pipeline.sh"
