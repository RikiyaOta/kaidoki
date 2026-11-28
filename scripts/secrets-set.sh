#!/usr/bin/env bash
# キーチェーンに秘密情報を登録する。値は security コマンドの対話入力で受け取り、
# 画面・シェル履歴・プロセス引数に残さない。
# 使い方: mise run secrets:set            # 全部
#         mise run secrets:set -- NAME    # 1つだけ
source "$(dirname "$0")/lib.sh"

names=("$@")
((${#names[@]})) || names=("${SECRET_NAMES[@]}")

for name in "${names[@]}"; do
  if security find-generic-password -s "$KEYCHAIN_SERVICE" -a "$name" >/dev/null 2>&1; then
    read -r -p "$name は登録済みです。上書きしますか？ [y/N] " ans
    [[ "$ans" == [yY] ]] || continue
  fi
  echo "$name を入力してください（2回。表示されません）"
  # -w を最後に値なしで置くと security が対話入力を求める
  security add-generic-password -U -s "$KEYCHAIN_SERVICE" -a "$name" -w
  log "$name を登録しました"
done
log "反映するには mise run up を実行してください"
