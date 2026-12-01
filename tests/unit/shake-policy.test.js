/**
 * 摇一摇「只停不启」策略单测（2026-12-01）。
 * 纯 Node 运行：node --test tests/unit/shake-policy.test.js
 * 不需要手机、不需要戒指、不需要用户配合。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  SHAKE_DEBOUNCE_MS,
  decideShakeAction,
} = require('../../src/meditation/shakePolicy');

const NOW = 1_700_000_000_000;
const base = (over = {}) => ({
  playing: false,
  enabled: true,
  now: NOW,
  lastShakeAt: NOW - 10_000,
  debounceMs: SHAKE_DEBOUNCE_MS,
  ...over,
});

test('TC-L-001 空闲时摇一摇不会启动冥想（核心改动）', () => {
  assert.equal(decideShakeAction(base()), 'idle');
});

test('TC-L-002 播放中摇一摇 = 停止', () => {
  assert.equal(decideShakeAction(base({ playing: true })), 'stop');
});

test('TC-L-003 开关关闭时，即使正在播放也不响应', () => {
  assert.equal(decideShakeAction(base({ playing: true, enabled: false })), 'disabled');
});

test('TC-L-004 去抖窗口内一律忽略（优先级高于播放/开关）', () => {
  assert.equal(decideShakeAction(base({ lastShakeAt: NOW - 1000 })), 'debounced');
  assert.equal(decideShakeAction(base({ playing: true, lastShakeAt: NOW - 1000 })), 'debounced');
  assert.equal(decideShakeAction(base({ enabled: false, lastShakeAt: NOW - 1000 })), 'debounced');
});

test('TC-L-005 去抖边界：正好 6000ms 可响应，5999ms 仍忽略', () => {
  assert.equal(decideShakeAction(base({ playing: true, lastShakeAt: NOW - SHAKE_DEBOUNCE_MS })), 'stop');
  assert.equal(decideShakeAction(base({ playing: true, lastShakeAt: NOW - SHAKE_DEBOUNCE_MS + 1 })), 'debounced');
});

test('TC-L-006 从未摇过（lastShakeAt=0）不应被去抖误伤', () => {
  assert.equal(decideShakeAction(base({ playing: true, lastShakeAt: 0 })), 'stop');
});

test('TC-L-007 源码契约：引擎不再有 shake 启动分支，设置页不再写「摇一摇开始」', () => {
  const root = path.resolve(__dirname, '../..');
  const engine = fs.readFileSync(path.join(root, 'src/meditation/AIMeditateEngine.ts'), 'utf8');
  const settings = fs.readFileSync(path.join(root, 'src/screens/SettingsScreen.tsx'), 'utf8');
  assert.ok(!/this\.start\([^)]*'shake'\)/.test(engine), '引擎仍存在 shake 启动播放');
  assert.ok(!/摇一摇戒指开始/.test(settings), '设置页仍宣称摇一摇可开始');
  assert.ok(/摇一摇停止冥想/.test(settings), '设置页标题未更新');
  const bridge = fs.readFileSync(path.join(root, 'src/ble/RingBleManager.ts'), 'utf8');
  assert.ok(/只停止正在播放的冥想/.test(bridge), '手势桥接注释未同步');
});
