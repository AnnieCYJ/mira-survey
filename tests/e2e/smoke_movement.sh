#!/bin/bash
# smoke_movement.sh —— 运动盲盒 + 轻松运动页 adb 冒烟回归
# 用法: ./tests/e2e/smoke_movement.sh [输出目录]
# 依赖: adb（设备已 USB 连接、USB 调试开）、uiautomator、screencap
# 说明: 只做「导航到达 + 截图存档」，人工对照 REGRESSION-2026-12-11.md 的核对点，
#       因为纯图像/视觉断言无法在 shell 里可靠自动化。每一步截图落盘供追溯。

set -u
OUT="${1:-/tmp/mira-smoke-$(date +%Y%m%d-%H%M%S)}"
mkdir -p "$OUT"
PKG="com.miraringfashion.app"
SHOT_N=0

say() { echo "[$(date +%H:%M:%S)] $*"; }
shot() {
  SHOT_N=$((SHOT_N+1))
  local name="$1"
  adb shell screencap -p /sdcard/_smoke.png >/dev/null 2>&1
  adb pull /sdcard/_smoke.png "$OUT/$(printf '%02d' $SHOT_N)_${name}.png" >/dev/null 2>&1
  say "截图: $(printf '%02d' $SHOT_N)_${name}.png"
}
tap_desc() { # 按 content-desc 精确点击（比硬编码坐标稳）
  local desc="$1"
  adb shell uiautomator dump /sdcard/_ui.xml >/dev/null 2>&1
  adb pull /sdcard/_ui.xml /tmp/_ui.xml >/dev/null 2>&1
  local xy=$(python3 - "$desc" << 'PY'
import sys,re,subprocess
d=sys.argv[1]; xml=open('/tmp/_ui.xml',encoding='utf-8').read()
m=re.search(r'content-desc="'+re.escape(d)+r'"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',xml)
if m:
    a=list(map(int,m.groups())); print((a[0]+a[2])//2,(a[1]+a[3])//2)
PY
)
  if [ -n "$xy" ]; then adb shell input tap $xy; say "点击[描述] $desc @ $xy"; else say "未找到描述: $desc"; fi
}
tap_text() { # 按可见文字点击
  local txt="$1"
  adb shell uiautomator dump /sdcard/_ui.xml >/dev/null 2>&1
  adb pull /sdcard/_ui.xml /tmp/_ui.xml >/dev/null 2>&1
  local xy=$(python3 - "$txt" << 'PY'
import sys,re
t=sys.argv[1]; xml=open('/tmp/_ui.xml',encoding='utf-8').read()
m=re.search(r'text="'+re.escape(t)+r'"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',xml)
if m:
    a=list(map(int,m.groups())); print((a[0]+a[2])//2,(a[1]+a[3])//2)
PY
)
  if [ -n "$xy" ]; then adb shell input tap $xy; say "点击[文字] $txt @ $xy"; else say "未找到文字: $txt"; fi
}
swipe_chips() { adb shell input swipe 900 1238 200 1238 300; sleep 0.8; }

say "=== 前置检查 ==="
adb devices | grep -q "device$" || { say "无设备连接，退出"; exit 1; }
adb shell am force-stop "$PKG"; sleep 1
adb shell monkey -p "$PKG" 1 >/dev/null 2>&1; sleep 4
say "App 已启动: $PKG"
shot "home"

say "=== 运动盲盒 ==="
tap_desc "行动"; sleep 2; shot "action_page"
swipe_chips
tap_text "运动盲盒"; sleep 1.5; shot "walkbox_filter"
# 盲盒卡片进入（筛选后第一张卡）
adb shell input tap 300 1600; sleep 3; shot "walkbox_setup"
tap_text "3 km"; sleep 1; shot "walkbox_3km"
tap_text "开始散步"; sleep 3; shot "walkbox_permission_or_wait"

say "=== 轻松运动 ==="
adb shell input keyevent 4; sleep 1
# 回行动页顶
adb shell am force-stop "$PKG"; sleep 1; adb shell monkey -p "$PKG" 1 >/dev/null 2>&1; sleep 4
tap_desc "行动"; sleep 2
swipe_chips
tap_text "轻松运动"; sleep 1.5; shot "gentle_filter"
adb shell input tap 300 1600; sleep 3; shot "gentle_hub"
# 问一问
tap_text "问一问"; sleep 3; shot "coach_autosend"
sleep 20; shot "coach_reply"
adb shell input keyevent 4; sleep 1.5
# 详情
adb shell input tap 300 1330; sleep 3; shot "detail"
adb shell input tap 915 955; sleep 2; shot "fullscreen" # 全屏为视频上自定义文字，uiautomator 取不到，用坐标
adb shell input keyevent 4; sleep 1.5; shot "after_fullscreen"
# 语音、问教练、开始
adb shell input tap 925 295; sleep 1; shot "voice_off"
adb shell input tap 260 2145; sleep 2.5; shot "coach_from_detail"
adb shell input keyevent 4; sleep 1.5
adb shell input tap 750 2145; sleep 3; shot "started"

say "=== 完成 ==="
say "截图目录: $OUT"
say "请对照 tests/e2e/REGRESSION-2026-12-11.md 逐项核对"
