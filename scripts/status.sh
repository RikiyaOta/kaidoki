#!/usr/bin/env bash
source "$(dirname "$0")/lib.sh"

colima list
if vm_running; then
  compose ps
  echo
  echo "最近のログ:"
  ls -1t "$ROOT/logs" 2>/dev/null | head -3 | while read -r f; do echo "== $f"; tail -5 "$ROOT/logs/$f"; done
fi
