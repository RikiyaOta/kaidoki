#!/usr/bin/env bash
# モデルの比較と費用の換算を、fetcher コンテナの中で実行する（docs/compare.md）。
# 使い方: scripts/compare.sh ai-cost | compare [options] | compare-match [options]
#         scripts/compare.sh compare-match --votes <投票画面で保存したファイル>
source "$(dirname "$0")/lib.sh"

if ! vm_running; then
  log "kaidoki VM が停止中です。先に mise run up を実行してください"
  exit 1
fi
require_vm_sees_repo

# 投票の結果はホストのダウンロード先にあるので、コンテナから見える data/ に写してから採点する
if [[ "${1:-}" == compare-match && "${2:-}" == --votes ]]; then
  votes="${3:?投票画面で保存したファイルを指定してください}"
  shift 3
  mkdir -p "$ROOT/data/compare/match"
  cp "$votes" "$ROOT/data/compare/match/votes.json"
  set -- compare-match --report "$@"
fi

compose --profile job build --quiet fetcher

# API キーは標準入力で渡す（コンテナの環境変数・プロセス引数・compose の設定に残さない）
key=""
if [[ "${1:-}" == compare* ]]; then
  key="$(security find-generic-password -s "$KEYCHAIN_SERVICE" -a OPENROUTER_API_KEY -w 2>/dev/null || true)"
fi
printf '%s' "$key" | compose run --rm -T fetcher node src/cli.ts "$@"
