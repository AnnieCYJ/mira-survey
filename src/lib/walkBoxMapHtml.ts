/**
 * 运动盲盒「行程地图」的 WebView HTML 生成（2026-12-04 瓦片底图优先版）。
 *
 * 用户实锤：「我希望是真实的地图，不是这种旁边啥也没有的。」
 * 真机（华为 P30）WebView 没有 WebGL → 矢量 JS 地图起不来，只能白屏。
 *
 * ★ 2026-12-04 架构修正（竞品同构）：
 *   竞品（COLMI 公版 App）能免费出真实底图，靠的是**底图在手机端渲染**，
 *   走「基础地图定位」大额池；轨迹来自手机 GPS；戒指只出步数/心率/卡路里。
 *   → 我们把底图改成**瓦片在客户端拼**（零 key、零 LBS 配额、不会锁、恒 0 元），
 *     轨迹用手机 GPS 自己采的路径，戒指数据照常叠在结果卡上。
 *
 * 渲染链（任一层成功即停）：
 *   ① 瓦片底图（Worker 代理 /v1/public/tile/{z}/{x}/{y}.png）+ GPS 轨迹 —— 真实底图，可拖动缩放
 *   ② 后端静态图（/v1/public/walk-staticmap → D1 缓存）—— 静态快照兜底
 *   ③ 腾讯 GL JS 矢量图 —— 需要 WebGL + key（iOS / 新机可用）
 *   ④ 腾讯静态图直连 —— 需要 key
 *   ⑤ 本地 SVG 示意图 —— 永不空白
 *
 * 合规：底图只用腾讯 / 高德 / OSM-CARTO（均需标注来源），坐标口径见各层。
 */
import { TENCENT_MAP_KEY } from '../config/mapKeys';
import { wgs84ToGcj02, type LatLon } from './geoCoordinate';
import { buildTileMapHtml } from './walkTileMapHtml';

export type WalkMapParams = {
  start: LatLon;
  dest: LatLon;
  path: LatLon[];
  revealName: string;
  /** 运行时从 Worker secret 读取的 key；不传则用源码占位符（触发 SVG 降级图）。 */
  mapKey?: string;
  /** 后端静态图 URL（bffWalkStaticMap 返回）；有它就优先渲染真实底图。 */
  staticMapUrl?: string | null;
  /** 瓦片代理前缀（形如 https://data.lunamiraring.com/v1/public/tile）；有它就渲染真实底图。 */
  tileBase?: string | null;
  /** 可见地图区在 WebView 里的纵向位置（百分比），用来把静态图铺在信息卡上方。 */
  stageTopPct?: number;
  /** 可见地图区高度（百分比）。 */
  stageHeightPct?: number;
  /** 可见地图区的 CSS 像素尺寸（用于 SVG 兜底图按同一宽高比绘制，不再裁切起终点）。 */
  stageWidth?: number;
  stageHeight?: number;
};

function safeJson(value: unknown) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function buildSchematicSvgInner(params: WalkMapParams) {
  const gcj = params.path.map(wgs84ToGcj02);
  const startG = wgs84ToGcj02(params.start);
  const destG = wgs84ToGcj02(params.dest);
  // 放弃时目的地远离轨迹末点，投影范围必须把它算进去，否则「终」会画到画布外。
  const lats = [...gcj.map((p) => p.lat), startG.lat, destG.lat];
  const lngs = [...gcj.map((p) => p.lon), startG.lon, destG.lon];
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const midLat = (minLat + maxLat) / 2;
  const cosLat = Math.cos((midLat * Math.PI) / 180);
  const spanX = Math.max((maxLng - minLng) * 111000 * cosLat, 20);
  const spanY = Math.max((maxLat - minLat) * 111000, 20);
  // ★ 2026-12-04：SVG 兜底图改为画在「可见地图区」内（与静态图同一块区域），
  //   宽高比与静态图一致 → 起终点一定都在画面里，不会被信息卡或裁切吃掉。
  const W = Math.max(240, Math.round(params.stageWidth ?? 360));
  const H = Math.max(240, Math.round(params.stageHeight ?? 640));
  const PAD = 58; // 给「起/终」圆点(半径20)与「出发/目的地」文字留边
  const scale = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY, 3);
  const cx = (minLng + maxLng) / 2;
  const cy = (minLat + maxLat) / 2;
  const project = (p: { lat: number; lon: number }) => ({
    x: W / 2 + (p.lon - cx) * 111000 * cosLat * scale,
    y: H / 2 - (p.lat - cy) * 111000 * scale,
  });
  const pts = gcj.map(project);
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const s = project(startG);
  const e = project(destG);
  const grid = Array.from({ length: 9 }, (_, i) => `<line x1="0" y1="${40 + i * 80}" x2="${W}" y2="${40 + i * 80}" stroke="rgba(255,255,255,.05)" stroke-width="1"/>`).join('') +
    Array.from({ length: 6 }, (_, i) => `<line x1="${i * 80}" y1="0" x2="${i * 80}" y2="${H}" stroke="rgba(255,255,255,.05)" stroke-width="1"/>`).join('');

  return `<svg width="100%" height="100%" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
${grid}
<path d="${d}" fill="none" stroke="rgba(31,76,126,.65)" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
<path d="${d}" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="20" fill="#FFFFFF" stroke="#1B2240" stroke-width="3"/>
<text x="${s.x.toFixed(1)}" y="${(s.y + 8).toFixed(1)}" text-anchor="middle" font-size="22" font-weight="600" fill="#1B2240">起</text>
<circle cx="${e.x.toFixed(1)}" cy="${e.y.toFixed(1)}" r="20" fill="#FFFFFF" stroke="#1B2240" stroke-width="3"/>
<text x="${e.x.toFixed(1)}" y="${(e.y + 8).toFixed(1)}" text-anchor="middle" font-size="22" font-weight="600" fill="#1B2240">终</text>
<text x="${s.x.toFixed(1)}" y="${(s.y - 32).toFixed(1)}" text-anchor="middle" font-size="13" fill="#FFFFFF">出发</text>
<text x="${e.x.toFixed(1)}" y="${(e.y - 32).toFixed(1)}" text-anchor="middle" font-size="13" fill="#FFFFFF">目的地</text>
</svg>`;
}

function buildSchematicHtml(params: WalkMapParams) {
  const stageTopPct = params.stageTopPct ?? 11.8;
  const stageHeightPct = params.stageHeightPct ?? 60;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;padding:0;width:100%;height:100%;background:#0F2E50;overflow:hidden;font-family:-apple-system,"PingFang SC",sans-serif;}
#stage{position:absolute;left:0;right:0;top:${stageTopPct}%;height:${stageHeightPct}%;overflow:hidden;}</style>
</head><body><div id="stage">${buildSchematicSvgInner(params)}</div></body></html>`;
}

/**
 * 腾讯静态地图 URL（第 ③ 层兜底用）。
 * 格式依据官方文档：markers=size:large|color:0x1B2240|label:起|lon,lat|...
 *                            path=weight:8|color:0xFFFFFF|lon,lat|lon,lat
 */
function buildTencentStaticUrl(points: number[][], key: string, startPoint: number[], destPoint: number[]) {
  const step = Math.max(1, Math.ceil(points.length / 50));
  const ds = points.filter((_, i) => i % step === 0 || i === points.length - 1);
  const coords = ds.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join('|');
  const markers =
    'markers=' + encodeURIComponent(
      `size:large|color:0x1B2240|label:起|${startPoint[0].toFixed(5)},${startPoint[1].toFixed(5)}` +
      `|size:large|color:0x1B2240|label:终|${destPoint[0].toFixed(5)},${destPoint[1].toFixed(5)}`,
    );
  return `https://apis.map.qq.com/ws/staticmap/v2/?size=540*1000&scale=2&${markers}` +
    `&path=${encodeURIComponent(`weight:8|color:0xFFFFFF|${coords}`)}` +
    `&key=${encodeURIComponent(key)}`;
}

function buildTencentHtml(
  points: number[][],
  key: string,
  startPoint: number[],
  destPoint: number[],
  fallbackSvg: string,
  workerStaticUrl: string | null,
  stageTopPct: number,
  stageHeightPct: number,
) {
  const data = safeJson(points);
  const startData = safeJson(startPoint);
  const destData = safeJson(destPoint);
  // 兜底资源内嵌进 JS 字符串：腾讯静态图（直连）与 SVG 示意图（最后防线）。
  const staticUrlJs = safeJson(key ? buildTencentStaticUrl(points, key, startPoint, destPoint) : '');
  const fallbackJs = safeJson(fallbackSvg);
  const workerJs = safeJson(workerStaticUrl || '');
  const glSrcJs = safeJson(key ? `https://map.qq.com/api/gljs?v=1.exp&key=${encodeURIComponent(key)}` : '');
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0F2E50;}
#stage{position:absolute;left:0;right:0;top:${stageTopPct}%;height:${stageHeightPct}%;overflow:hidden;display:none;}
#stage img{width:100%;height:100%;object-fit:cover;display:block;}
#map{position:absolute;left:0;top:0;width:100%;height:100%;}
</style>
</head><body>
<div id="stage"><img id="staticImg" alt=""/></div>
<div id="map"></div>
<script>
(function(){
  var settled = false;
  var stage = document.getElementById('stage');
  var img = document.getElementById('staticImg');
  var mapEl = document.getElementById('map');
  var WORKER_STATIC = ${workerJs};
  var TENCENT_STATIC = ${staticUrlJs};
  var GL_SRC = ${glSrcJs};

  function showSvg(){
    if (settled) return;
    settled = true;
    hideMap();
    // SVG 兜底图画在同一块可见地图区里，比例与静态图一致 → 起终点不会被裁掉
    if (stage) { stage.style.display = 'block'; stage.innerHTML = ${fallbackJs}; }
    else { document.body.innerHTML = ${fallbackJs}; }
  }
  function hideStage(){ if (stage) stage.style.display = 'none'; }
  function hideMap(){ if (mapEl) mapEl.style.display = 'none'; }

  // ── 第 ③ 层：腾讯静态图直连（需要 key；后端静态图挂了但腾讯 key 还有效时兜底）
  function tryTencentStatic(){
    if (settled) return;
    if (!TENCENT_STATIC) { showSvg(); return; }
    var t = new Image();
    t.onload = function(){
      if (settled) return;
      settled = true;
      hideStage(); hideMap();
      document.body.innerHTML = '';
      t.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;';
      document.body.appendChild(t);
    };
    t.onerror = function(){ showSvg(); };
    t.src = TENCENT_STATIC;
    setTimeout(function(){ if (!settled && !t.naturalWidth) showSvg(); }, 10000);
  }

  // ── 第 ② 层：腾讯 GL JS 矢量图（需要 WebGL；华为 P30 的 WebView 无 WebGL → 自动落到第 ③ 层）
  function tryGl(){
    if (settled) return;
    try {
      if (typeof TMap === 'undefined') throw new Error('TMap missing');
      var testCanvas = document.createElement('canvas');
      var gl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl');
      if (!gl) throw new Error('webgl unavailable');

      var pts = ${data};
      var s0 = ${startData}, e0 = ${destData};
      var ll = pts.map(function(p){ return new TMap.LatLng(p[0], p[1]); });
      var s = new TMap.LatLng(s0[0], s0[1]);
      var e = new TMap.LatLng(e0[0], e0[1]);
      var map = new TMap.Map('map', { center: s, zoom: 15 });
      // 视野必须同时容纳起点、目的地与实际轨迹：放弃时目的地不在轨迹末端，否则会被裁出画面。
      var bounds = new TMap.LatLngBounds(s, s);
      bounds.extend(e);
      ll.forEach(function(p){ bounds.extend(p); });
      // bottom padding 要大于底部信息卡高度，否则起终点会被卡片盖住。
      map.fitBounds(bounds, { padding: { top: 110, bottom: 360, left: 44, right: 44 }, maxZoom: 17 });

      new TMap.MultiPolyline({
        map: map,
        styles: {
          track: new TMap.PolylineStyle({
            color: '#FFFFFF', width: 8, borderWidth: 2,
            borderColor: 'rgba(31,76,126,0.65)', lineCap: 'round'
          })
        },
        geometries: [{ id: 'walked', styleId: 'track', paths: ll }]
      });

      function pin(text){
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">' +
          '<circle cx="32" cy="32" r="24" fill="#FFFFFF" stroke="#1B2240" stroke-width="3"/>' +
          '<text x="32" y="41" text-anchor="middle" font-size="26" font-family="sans-serif" font-weight="600" fill="#1B2240">' + text + '</text>' +
          '</svg>');
      }
      new TMap.MultiMarker({
        map: map,
        styles: {
          start: new TMap.MarkerStyle({ width: 32, height: 32, anchor: { x: 16, y: 16 }, src: pin('起') }),
          end: new TMap.MarkerStyle({ width: 32, height: 32, anchor: { x: 16, y: 16 }, src: pin('终') })
        },
        geometries: [
          { id: 'start', styleId: 'start', position: s },
          { id: 'end', styleId: 'end', position: e }
        ]
      });
      new TMap.MultiLabel({
        map: map,
        styles: {
          tag: new TMap.LabelStyle({ color: '#FFFFFF', size: 13, offset: { x: 0, y: -28 }, alignment: 'center', verticalAlignment: 'middle' })
        },
        geometries: [
          { id: 's-label', styleId: 'tag', position: s, content: '出发' },
          { id: 'e-label', styleId: 'tag', position: e, content: '目的地' }
        ]
      });
      settled = true;
      hideStage();
    } catch (err) {
      tryTencentStatic();
    }
  }

  function loadGlAndTry(){
    if (settled) return;
    if (!GL_SRC) { tryTencentStatic(); return; }
    var done = false;
    var s = document.createElement('script');
    s.src = GL_SRC;
    s.onload = function(){ if (!done) { done = true; tryGl(); } };
    s.onerror = function(){ if (!done) { done = true; tryTencentStatic(); } };
    document.head.appendChild(s);
    setTimeout(function(){ if (!done) { done = true; tryTencentStatic(); } }, 6000);
  }

  // ── 第 ① 层：后端静态图（真实底图 + 起终点 + 轨迹；D1 缓存命中不再耗配额）
  if (WORKER_STATIC) {
    stage.style.display = 'block';
    img.onload = function(){ if (!settled) settled = true; };
    img.onerror = function(){ hideStage(); loadGlAndTry(); };
    img.src = WORKER_STATIC;
    setTimeout(function(){ if (!settled && !img.naturalWidth) { hideStage(); loadGlAndTry(); } }, 12000);
  } else {
    loadGlAndTry();
  }
})();
</script></body></html>`;
}

/**
 * 瓦片底图页（第 ① 层）：真实底图 + GPS 轨迹 + 起终点标记，可拖动缩放。
 * 瓦片全失败时通过 window.__miraTileFail 通知外层降级（由 buildWalkBoxMapHtml 拼装）。
 */
function buildTilePage(params: WalkMapParams, fallbackHtml: string) {
  const tileHtml = buildTileMapHtml({
    start: params.start,
    dest: params.dest,
    path: params.path,
    revealName: params.revealName,
    tileBase: params.tileBase ?? '',
    stageTopPct: params.stageTopPct ?? 11.8,
    stageHeightPct: params.stageHeightPct ?? 60,
  });
  // 在瓦片脚本之前注入失败回调 + 降级 HTML
  const injected = tileHtml.replace(
    '<script>\n(function(){',
    `<script>
window.__miraTileFail = function(){
  try {
    var f = document.getElementById('__mira_fallback');
    if (!f) {
      f = document.createElement('div');
      f.id = '__mira_fallback';
      f.style.cssText = 'position:absolute;left:0;right:0;top:0;height:100%;';
      document.body.appendChild(f);
    }
    f.innerHTML = ${safeJson(fallbackHtml)};
  } catch (e) {}
};
</script>
<script>
(function(){`,
  );
  return injected;
}

export function buildWalkBoxMapHtml(params: WalkMapParams) {
  const key = (params.mapKey ?? TENCENT_MAP_KEY).trim();
  const hasKey = key.length > 0 && !key.includes('Please apply');
  const gcj = params.path.map(wgs84ToGcj02);
  const points = gcj.map((p) => [p.lat, p.lon]);
  const startG = wgs84ToGcj02(params.start);
  const destG = wgs84ToGcj02(params.dest);
  const stageTopPct = params.stageTopPct ?? 11.8;
  const stageHeightPct = params.stageHeightPct ?? 60;
  const fallbackSvg = buildSchematicSvgInner(params);

  // ★ 第 ① 层：瓦片底图（零 key、零配额、不会锁）+ GPS 轨迹 —— 竞品同构架构。
  //   瓦片全失败时页面内自动降级到 SVG 示意图（永不空白）。
  if (params.tileBase) {
    return buildTilePage(params, buildSchematicHtml(params));
  }

  // 没有瓦片代理时走旧链：后端静态图 → 腾讯 GL JS → 腾讯静态图 → SVG
  // 有后端静态图时不需要 key 也能出真实底图；没有 key 且没有静态图 → 直接 SVG
  if (!hasKey && !params.staticMapUrl) return buildSchematicHtml(params);
  return buildTencentHtml(
    points,
    hasKey ? key : '',
    [startG.lat, startG.lon],
    [destG.lat, destG.lon],
    fallbackSvg,
    params.staticMapUrl ?? null,
    stageTopPct,
    stageHeightPct,
  );
}

export function buildWalkBoxMapSource(params: WalkMapParams) {
  return { html: buildWalkBoxMapHtml(params) };
}
