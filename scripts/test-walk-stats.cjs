// Run with: node scripts/test-walk-stats.cjs
// 运动盲盒结果页指标计算单测（Horizon 门禁：可自动跑的必须自动跑）
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

function load(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.require = id => { throw new Error('Unexpected import: ' + id); };
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    filename,
  );
  return mod.exports;
}

function main() {
  const S = load('src/lib/walkStats.ts');
  let n = 0;
  const t = (name, fn) => { fn(); n++; console.log('  ok ' + name); };

  console.log('walkStats 单测');

  // ── 用时格式 ──
  t('fmtElapsed 补零', () => {
    assert.equal(S.fmtElapsed(0), '00:00');
    assert.equal(S.fmtElapsed(65), '01:05');
    assert.equal(S.fmtElapsed(3725), '1:02:05');
  });

  // ── 配速格式 ──
  t('fmtPace 秒/公里 → 分\'秒"', () => {
    assert.equal(S.fmtPace(522), '8\'42"');
    assert.equal(S.fmtPace(60), '1\'00"');
    assert.equal(S.fmtPace(3599), '59\'59"');
  });
  t('fmtPace 异常值 → null（UI 显示 —）', () => {
    assert.equal(S.fmtPace(null), null);
    assert.equal(S.fmtPace(0), null);
    assert.equal(S.fmtPace(-5), null);
    assert.equal(S.fmtPace(3600), null);
    assert.equal(S.fmtPace(NaN), null);
  });

  // ── 速度格式 ──
  t('fmtSpeed 两位小数', () => {
    assert.equal(S.fmtSpeed(4.2857), '4.29');
    assert.equal(S.fmtSpeed(0), null);
    assert.equal(S.fmtSpeed(null), null);
  });

  // ── 状态文案（只陈述事实，不评分）──
  t('walkStatusText', () => {
    assert.equal(S.walkStatusText('arrived', 1800, 1800), '走到了');
    assert.equal(S.walkStatusText('quit', 1116, 1800), '走到 62%');
    assert.equal(S.walkStatusText('quit', 0, 1800), '没走到');
    assert.equal(S.walkStatusText('quit', 500, 0), '没走到');
    assert.equal(S.walkStatusText('quit', 99999, 1800), '走到 100%');
  });

  // ── 主计算 ──
  t('deriveWalkMetrics 正常一程', () => {
    const d = S.deriveWalkMetrics({
      distanceM: 1280, elapsedSec: 1104, avgHr: 96, steps: 2184, kcal: 112, targetM: 1800, phase: 'arrived',
    });
    assert.equal(d.distanceTxt, '1.28');
    assert.equal(d.distanceUnit, 'km 已走');
    assert.equal(d.elapsedTxt, '18:24');
    assert.equal(d.hrTxt, '96');
    assert.equal(d.stepsTxt, '2184');
    assert.equal(d.kcalTxt, '112');
    assert.equal(d.statusTxt, '走到了');
  });

  t('配速与速度互为校验（pace = 3600 / speed）', () => {
    const d = S.deriveWalkMetrics({
      distanceM: 2000, elapsedSec: 1200, avgHr: 90, steps: 3000, kcal: 150, targetM: 2000, phase: 'arrived',
    });
    assert.equal(d.speedTxt, '6.00');
    assert.equal(d.paceSecPerKm, 600);
    assert.equal(d.paceTxt, '10\'00"');
    assert.equal(Math.round(3600 / d.speedKmh), d.paceSecPerKm);
  });

  t('距离太短/用时太短 → 不给配速与速度（不编数）', () => {
    const d = S.deriveWalkMetrics({
      distanceM: 5, elapsedSec: 10, avgHr: null, steps: null, kcal: null, targetM: 1800, phase: 'arrived',
    });
    assert.equal(d.paceTxt, null);
    assert.equal(d.speedTxt, null);
    assert.equal(d.hrTxt, null);
    assert.equal(d.stepsTxt, null);
    assert.equal(d.kcalTxt, null);
  });

  t('心率越界不显示（30~210 之外视为坏值）', () => {
    assert.equal(S.deriveWalkMetrics({ distanceM: 1000, elapsedSec: 600, avgHr: 250, steps: 1, kcal: 1, targetM: 1000, phase: 'arrived' }).hrTxt, null);
    assert.equal(S.deriveWalkMetrics({ distanceM: 1000, elapsedSec: 600, avgHr: 12, steps: 1, kcal: 1, targetM: 1000, phase: 'arrived' }).hrTxt, null);
    assert.equal(S.deriveWalkMetrics({ distanceM: 1000, elapsedSec: 600, avgHr: 60, steps: 1, kcal: 1, targetM: 1000, phase: 'arrived' }).hrTxt, '60');
  });

  t('distanceM < 1000 时用米', () => {
    const d = S.deriveWalkMetrics({ distanceM: 480, elapsedSec: 300, avgHr: 80, steps: 500, kcal: 40, targetM: 1000, phase: 'quit' });
    assert.equal(d.distanceTxt, '480');
    assert.equal(d.distanceUnit, 'm 已走');
  });

  // ── 戒指活动量快照 ──
  t('ringActivitySnapshot 优先 stepDaily', () => {
    const s = S.ringActivitySnapshot(
      { stepDaily: { '2026-12-04': { steps: 8000, distance: 5.2, calorie: 300 } }, daily: { steps: 1, calorie: 2 } },
      '2026-12-04',
    );
    assert.deepEqual(s, { steps: 8000, kcal: 300, distanceKm: 5.2 });
  });
  t('ringActivitySnapshot 退回 ring.daily', () => {
    const s = S.ringActivitySnapshot({ daily: { steps: 1234, calorie: 56 } }, '2026-12-04');
    assert.equal(s.steps, 1234);
    assert.equal(s.kcal, 56);
  });
  t('ringActivitySnapshot 都没有 → null', () => {
    const s = S.ringActivitySnapshot(null, '2026-12-04');
    assert.deepEqual(s, { steps: null, kcal: null, distanceKm: null });
  });

  // ── 差值结算 ──
  t('diffActivity 正常增量', () => {
    const d = S.diffActivity({ steps: 1000, kcal: 50 }, { steps: 2184, kcal: 162 });
    assert.deepEqual(d, { steps: 1184, kcal: 112 });
  });
  t('diffActivity 基线缺失 → null（不显示假 0）', () => {
    assert.deepEqual(S.diffActivity(null, { steps: 100, kcal: 10 }), { steps: null, kcal: null });
  });
  t('diffActivity 负增量（设备重置）→ null', () => {
    assert.deepEqual(S.diffActivity({ steps: 5000, kcal: 300 }, { steps: 10, kcal: 2 }), { steps: null, kcal: null });
  });

  // ── 心率均值 ──
  t('avgHrOf 少于 2 个点 → null', () => {
    assert.equal(S.avgHrOf([]), null);
    assert.equal(S.avgHrOf([72]), null);
  });
  t('avgHrOf 过滤坏值后求均值', () => {
    assert.equal(S.avgHrOf([80, 90, 100]), 90);
    assert.equal(S.avgHrOf([80, 999, 100]), 90);
  });

  // ── 日期 key ──
  t('walkDayKey 补零', () => {
    assert.equal(S.walkDayKey(new Date(2026, 11, 4, 8, 0, 0).getTime()), '2026-12-04');
    assert.equal(S.walkDayKey(new Date(2026, 0, 1, 0, 0, 0).getTime()), '2026-01-01');
  });

  console.log('\n全部通过：' + n + ' 组断言');
}

main();
