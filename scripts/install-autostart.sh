#!/usr/bin/env bash
# ログイン時に mise run up を実行する LaunchAgent を登録／解除する。
source "$(dirname "$0")/lib.sh"

LABEL="com.kaidoki.up"
DEST="${HOME}/Library/LaunchAgents/${LABEL}.plist"
DOMAIN="gui/$(id -u)"

if [[ "${1:-}" == "--uninstall" ]]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  rm -f "$DEST"
  log "LaunchAgent を解除しました"
  exit 0
fi

mkdir -p "$(dirname "$DEST")" "${ROOT}/logs"
sed -e "s#__ROOT__#${ROOT}#g" -e "s#__HOME__#${HOME}#g" "${ROOT}/ops/launchd/kaidoki-up.plist" >"$DEST"
plutil -lint "$DEST" >/dev/null
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
launchctl bootstrap "$DOMAIN" "$DEST"
log "LaunchAgent を登録しました: $DEST（次回ログインから自動で mise run up）"
