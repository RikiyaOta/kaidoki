#!/usr/bin/env bash
# kaidoki 専用 VM を起動し、compose を立ち上げる。何度実行しても安全。
source "$(dirname "$0")/lib.sh"

if vm_running; then
  log "colima プロファイル '${PROFILE}' は起動済み"
else
  log "colima プロファイル '${PROFILE}' を起動します"
  # colima start はホスト全体の既定 context を書き換えるので、起動前の値に戻す
  prev_context="$(host_docker context show 2>/dev/null || true)"
  colima start -p "$PROFILE" --vm-type vz --cpu 2 --memory 4 --disk 30 \
    --mount "${ROOT}:w"
  now_context="$(host_docker context show 2>/dev/null || true)"
  if [[ -n "$prev_context" && "$now_context" != "$prev_context" ]]; then
    host_docker context use "$prev_context" >/dev/null
    log "ホストの既定 docker context を '${prev_context}' に戻しました"
  fi
fi

require_vm_sees_repo

mkdir -p "${ROOT}/data" "${ROOT}/logs" "${ROOT}/local/stores"

# R2 の認証情報（local/r2.json）は本人だけが読めるようにしておく
if [[ -f "$R2_CREDENTIALS" ]]; then
  chmod 600 "$R2_CREDENTIALS"
else
  log "local/r2.json がないため、R2 へのアップロードはスキップされる（docs/operations.md）"
fi
if ! compgen -G "${ROOT}/local/stores/*.ts" >/dev/null; then
  log "local/stores/ に店のアダプタがない（docs/stores.md）"
fi

load_secrets
log "compose を起動します（${DOCKER_HOST}）"
# ジョブ用イメージ（fetcher/claude/uploader）も最新のコードでビルドしておく
compose --profile job build
compose up -d --build --remove-orphans --force-recreate
compose ps
