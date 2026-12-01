#!/usr/bin/env bash
# 敲击手势真机判定助手（2026-12-01）
#   bash tests/e2e/gesture-knock-check.sh arm   → 清空旧事件、冷启动挂全手势探针
#   （用户做动作：摇一摇 / 轻敲一下 / 快敲两下）
#   bash tests/e2e/gesture-knock-check.sh read  → 拉取落盘事件并给出判定
set -uo pipefail
PKG=com.miraringfashion.app
FILE=/sdcard/Android/data/$PKG/files/gesture_probe_events.txt
LOCAL=/tmp/gesture_probe_events.txt
LOG=/tmp/gesture_probe_logcat.txt

arm() {
  adb shell "rm -f $FILE" >/dev/null 2>&1
  adb logcat -c >/dev/null 2>&1
  adb shell "am start -S -a android.intent.action.VIEW -d 'miraringfashion://dev/gestureprobe'" >/dev/null 2>&1
  sleep 6
  adb pull "$FILE" "$LOCAL" >/dev/null 2>&1
  echo "--- 探针挂载情况 ---"
  grep -cF 'PROBE ARMED' "$LOCAL" 2>/dev/null || echo 0
  adb logcat -d -v brief | grep -E 'RINGPROBE|GESTUREPROBE|GESTURECAP|connStatus|status=ready' | tail -20
  echo "现在请做动作，完成后运行: bash tests/e2e/gesture-knock-check.sh read"
}

readout() {
  adb pull "$FILE" "$LOCAL" >/dev/null 2>&1
  adb logcat -d -v brief > "$LOG" 2>/dev/null
  echo "--- 落盘手势事件（去掉 ARMED 标记）---"
  grep -vE '^=== PROBE ARMED' "$LOCAL" 2>/dev/null || true
  echo "--- 事件统计 ---"
  sed -E 's/^[0-9]{2}-[0-9]{2} [0-9:]+\s+//' "$LOCAL" 2>/dev/null \
    | grep -vE '^=== PROBE ARMED' | sort | uniq -c | sort -rn || true
  echo "--- logcat 手势行 ---"
  grep -E 'RINGPROBE|RINGGESTURE|GESTURECAP|AIMeditate. shake' "$LOG" | tail -40 || true
}

case "${1:-}" in
  arm) arm ;;
  read) readout ;;
  *) echo "用法: $0 arm|read" ;;
esac
