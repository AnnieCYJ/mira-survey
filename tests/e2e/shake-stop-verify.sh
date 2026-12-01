#!/usr/bin/env bash
# 摇一摇「只停不启」自动化验收（2026-12-01）
#
# 不需要用户佩戴戒指、不需要手工做手势：
#   通过 dev 深链让 native 注入与真机同路径的 onRingGesture 事件，
#   再读 logcat 断言引擎决策。可在用户睡觉时由 CI / Agent 直接跑。
#
# 用法：bash tests/e2e/shake-stop-verify.sh
set -uo pipefail

ADB="${ADB:-adb}"
OUT="$(cd "$(dirname "$0")/../docs" && pwd)"
LOG="$OUT/shake-stop-device.log"
PASS=0
FAIL=0

ok()   { printf '  \033[32mPASS\033[0m %s\n' "$1"; PASS=$((PASS + 1)); }
bad()  { printf '  \033[31mFAIL\033[0m %s\n' "$1"; FAIL=$((FAIL + 1)); }
has()  { grep -qF -- "$2" "$1"; }
count() { grep -cF -- "$2" "$1" || true; }

expect_has() {
  if has "$1" "$2"; then ok "$3"; else bad "$3  (未找到: $2)"; fi
}
expect_no() {
  if has "$1" "$2"; then bad "$3  (不应出现: $2)"; else ok "$3"; fi
}

# 冷投递深链（前台时 Linking 不触发 onNewIntent，必须 -S）
# ★ 关键：URL 里的 & 必须在「远端 shell」里被引号包住，否则会被当成后台操作符截断 setup 参数
deep() {
  "$ADB" shell "am start -S -a android.intent.action.VIEW -d '$1'" >/dev/null 2>&1
}

capture() {
  "$ADB" logcat -d -v brief > "$LOG" 2>/dev/null
  # 每个场景留一份独立证据，避免后一场景覆盖前一场景
  cp "$LOG" "$OUT/shake-stop-$1.log"
}

printf '摇一摇只停不启 · 自动化验收\n设备: %s\n\n' "$("$ADB" get-state 2>&1)"

# ── TC-L-101 空闲摇一摇：开启开关但没在播 → 不启动、不出声 ──
printf 'TC-L-101 空闲摇一摇不启动\n'
"$ADB" logcat -c >/dev/null 2>&1
deep 'miraringfashion://dev/gesturesim?event=shake&setup=enable'
sleep 4
capture TC-L-101
expect_has "$LOG" 'event=shake' 'native 手势事件到达'
expect_has "$LOG" 'shake action=idle' '引擎判定为空闲（不启动）'
expect_has "$LOG" 'status playing=false preset=- trigger=-' '最终状态：未在播放'
expect_no  "$LOG" '[AIMeditate] start preset=' '没有创建任何音轨'

# ── TC-L-102 播放中摇一摇：停止 ──
printf '\nTC-L-102 播放中摇一摇停止\n'
"$ADB" logcat -c >/dev/null 2>&1
deep 'miraringfashion://dev/gesturesim?event=shake&setup=start'
sleep 7
capture TC-L-102
expect_has "$LOG" 'start preset=' '已手动造出播放场景'
expect_has "$LOG" 'shake action=stop' '引擎判定为停止'
expect_has "$LOG" '[AIMeditate] shake → stop' '执行停止'
expect_has "$LOG" '[AIMeditate] stopped' '音轨已卸载'
expect_has "$LOG" 'status playing=false preset=- trigger=-' '最终状态：已停止'

# ── TC-L-103 一轮多摇：只响应第一次，尾波被 6s 去抖挡掉 ──
printf '\nTC-L-103 连续两次摇动只生效一次\n'
"$ADB" logcat -c >/dev/null 2>&1
deep 'miraringfashion://dev/gesturesim?event=shake&setup=start&count=2'
sleep 7
capture TC-L-103
stops=$(count "$LOG" 'shake action=stop')
debounced=$(count "$LOG" 'shake action=debounced')
if [ "$stops" -eq 1 ] && [ "$debounced" -ge 1 ]; then
  ok "第一次停止($stops) + 尾波去抖($debounced)"
else
  bad "期望 stop=1 且 debounced>=1，实得 stop=$stops debounced=$debounced"
fi

# ── TC-L-104 开关关闭：摇一摇完全不响应 ──
printf '\nTC-L-104 开关关闭时摇一摇无效\n'
"$ADB" logcat -c >/dev/null 2>&1
deep 'miraringfashion://dev/gesturesim?event=shake&setup=disable'
sleep 4
capture TC-L-104
expect_has "$LOG" 'shake action=disabled' '开关关闭被拦截'
expect_has "$LOG" 'status playing=false preset=- trigger=-' '没有启动播放'

# ── 收尾：把设置恢复为开启（避免影响用户后续真机体验）──
deep 'miraringfashion://dev/gesturesim?event=__none__&setup=enable' >/dev/null 2>&1
sleep 2

printf '\n──────────────────────────────\n'
printf 'PASS=%d  FAIL=%d\n' "$PASS" "$FAIL"
printf '日志: %s\n' "$LOG"
[ "$FAIL" -eq 0 ]
