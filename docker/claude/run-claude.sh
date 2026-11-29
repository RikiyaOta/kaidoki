#!/bin/sh
# 使い方: run-claude <job_dir>
#   /work/in/<job_dir>/prompt.md  … プロンプト本文
#   /work/in/<job_dir>/schema.json … 出力の JSON Schema
# 結果（claude の --output-format json）を stdout に出す。ファイルは書かない。
set -eu
job="${1:?job dir required}"
in="/work/in/$job"

if [ -r /run/secrets/claude_oauth_token ]; then
  CLAUDE_CODE_OAUTH_TOKEN="$(cat /run/secrets/claude_oauth_token)"
  export CLAUDE_CODE_OAUTH_TOKEN
fi
if [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
  echo "claude_oauth_token が未設定です（mise run secrets:set）" >&2
  exit 2
fi

# Read 以外のツールは使わせない。設定ファイル・MCP・セッション保存もなし。
exec claude -p \
  --model "${KAIDOKI_MODEL:-opus}" \
  --restricted --strict-mcp-config \
  --tools "Read" \
  --permission-prompts none \
  --no-session-persistence \
  --output-format json \
  --json-schema "$(cat "$in/schema.json")" \
  < "$in/prompt.md"
