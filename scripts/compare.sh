#!/usr/bin/env bash
# モデルの比較と費用の換算を、fetcher コンテナの中で実行する（docs/compare.md）。
# 使い方: scripts/compare.sh ai-cost | compare [options]
source "$(dirname "$0")/lib.sh"

if ! vm_running; then
  log "kaidoki VM が停止中です。先に mise run up を実行してください"
  exit 1
fi
require_vm_sees_repo
compose --profile job build --quiet fetcher

# API キーは標準入力で渡す（コンテナの環境変数・プロセス引数・compose の設定に残さない）
key=""
if [[ "${1:-}" == compare ]]; then
  key="$(security find-generic-password -s "$KEYCHAIN_SERVICE" -a OPENROUTER_API_KEY -w 2>/dev/null || true)"
fi
printf '%s' "$key" | compose run --rm -T fetcher node src/cli.ts "$@"
