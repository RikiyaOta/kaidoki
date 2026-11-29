#!/usr/bin/env bash
# パイプライン本体。scheduler コンテナの中で動く（cron と mise run pipeline の両方から）。
#   fetch → extract(claude) → match(claude) → site-data → upload（R2）
# サイトのビルドとデプロイは GitHub Actions が R2 のデータを取りに来て行う。
# 各ステップは別コンテナ（compose run）で、ネットワークと秘密情報をステップごとに絞る。
set -uo pipefail

ROOT="${KAIDOKI_ROOT:?KAIDOKI_ROOT is required}"
cd "$ROOT"
mkdir -p logs data/state data/claude-out
LOG="logs/$(TZ=Asia/Tokyo date +%F).log"
exec > >(tee -a "$LOG") 2>&1

say() { echo "$(TZ=Asia/Tokyo date '+%F %T') [pipeline] $*"; }

# 二重起動しない
exec 9>data/state/pipeline.lock
if ! flock -n 9; then
  say "別のパイプラインが実行中のため終了"
  exit 0
fi

# scheduler の /run/secrets から、compose run に渡す環境変数を作る（値は表示しない）
read_secret() { [[ -r "/run/secrets/$1" ]] && cat "/run/secrets/$1" || true; }
export CLAUDE_CODE_OAUTH_TOKEN="$(read_secret claude_oauth_token)"

run() { docker compose -f "$ROOT/compose.yaml" run --rm -T --quiet-pull "$@" 2> >(grep -v -E '^ ?Container |^\s*$' >&2); }
app() { run fetcher node src/cli.ts "$@"; }

claude_job() {
  local job="$1" out="data/claude-out/$1.json"
  say "claude: $job"
  if run claude "$job" >"$out.tmp"; then
    mv "$out.tmp" "$out"
  else
    say "claude: $job 失敗（次回再試行）"
    rm -f "$out.tmp"
    return 1
  fi
}

say "開始"
failed=0

# 1. fetch
app fetch
rc=$?
case $rc in
  0) say "新しいチラシあり" ;;
  3) say "新しいチラシなし" ;;
  *) say "fetch 失敗（rc=$rc）。前回のデータで続行"; failed=1 ;;
esac

# 2. extract（未抽出のチラシがあれば。前回失敗したものもここで再試行される）
if [[ -z "$CLAUDE_CODE_OAUTH_TOKEN" ]]; then
  say "CLAUDE_CODE_OAUTH_TOKEN が未登録のため、抽出と判定をスキップ"
else
  for job in $(app prepare-extract); do
    claude_job "$job" && app ingest-extract "$job" || failed=1
  done

  # 3. match（商品・好み・日付のどれかが変わったときだけ）
  job="$(app prepare-match)"
  if [[ -n "$job" ]]; then
    claude_job "$job" && app ingest-match "$job" || failed=1
  fi
fi

# 4. サイト用データ
app site-data || failed=1

# 5. R2 に置く（R2 の認証情報があるときだけ）
if [[ -r local/r2.json ]]; then
  run uploader || failed=1
else
  say "local/r2.json がないため、R2 へのアップロードをスキップ（docs/operations.md）"
fi

say "終了（failed=$failed）"
exit $failed
