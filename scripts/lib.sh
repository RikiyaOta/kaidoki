# shellcheck shell=bash
# 共通設定。各スクリプトから source する。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE="${KAIDOKI_PROFILE:-kaidoki}"
# ホストの ~/.docker（Docker Desktop の資格情報ヘルパーや既定 context）には依存しない。
# 接続先は kaidoki VM のソケットを直接指定し、docker の設定はリポジトリ内の .docker を使う。
unset DOCKER_CONTEXT
export DOCKER_HOST="unix://${HOME}/.colima/${PROFILE}/docker.sock"
export DOCKER_CONFIG="${ROOT}/.docker"
# 資格情報ヘルパーなし、buildx は mise で入れたものを使う
mkdir -p "$DOCKER_CONFIG"
printf '{"cliPluginsExtraDirs":["%s"]}\n' "$(mise where github:docker/buildx)" >"${DOCKER_CONFIG}/config.json"
# ホスト側の既定 context（他プロジェクト用）を読むためのヘルパー
host_docker() { env -u DOCKER_HOST -u DOCKER_CONFIG -u DOCKER_CONTEXT docker "$@"; }
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-kaidoki}"
export KAIDOKI_ROOT="$ROOT"
export KAIDOKI_UID="${KAIDOKI_UID:-$(id -u)}"
export KAIDOKI_GID="${KAIDOKI_GID:-$(id -g)}"
KEYCHAIN_SERVICE="kaidoki"

# キーチェーンに置く秘密情報の名前（キーチェーンの account 名 = 環境変数名）。
# R2 の認証情報はキーチェーンではなく local/r2.json（chmod 600）に置く（docs/operations.md）
SECRET_NAMES=(CLAUDE_CODE_OAUTH_TOKEN)
R2_CREDENTIALS="${ROOT}/local/r2.json"

log() { printf '[kaidoki] %s\n' "$*" >&2; }

compose() { docker-compose -f "$ROOT/compose.yaml" "$@"; }

vm_running() {
  colima status -p "$PROFILE" >/dev/null 2>&1
}

# VM の中からリポジトリが見えるか。scheduler はリポジトリを同じ絶対パスでマウントするので、
# 見えないと空のディレクトリがマウントされ、scripts/pipeline.sh などが見つからなくなる。
# VM の起動後にリポジトリを消して同じパスに clone し直すと、こうなる（共有は起動時のディレクトリに結び付く）。
require_vm_sees_repo() {
  if ! colima ssh -p "$PROFILE" -- test -f "${ROOT}/compose.yaml" >/dev/null 2>&1; then
    log "kaidoki VM の中から ${ROOT} が見えません"
    log "VM を起動し直してください: mise run down -- --vm && mise run up"
    exit 1
  fi
}

# キーチェーンから読み出して環境変数にする（値は表示しない）
load_secrets() {
  local name val missing=()
  for name in "${SECRET_NAMES[@]}"; do
    if val="$(security find-generic-password -s "$KEYCHAIN_SERVICE" -a "$name" -w 2>/dev/null)"; then
      export "$name=$val"
    else
      missing+=("$name")
      export "$name="
    fi
  done
  if ((${#missing[@]})); then
    log "キーチェーンに未登録: ${missing[*]}（mise run secrets:set で登録）"
  fi
}
