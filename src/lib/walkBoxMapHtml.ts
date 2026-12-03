/**
 * 运动盲盒「行程地图」的 WebView HTML 生成。
 *
 * 合规：只使用腾讯地图 GL JS（国内合规图源之一），坐标统一 GCJ-02。
 * - 已配置 key：真实腾讯矢量底图 + 起点/终点标记 + 实际轨迹折线。
 * - 未配置 key：本地 SVG 示意路线（同样展示起点、终点、走过的线），不加载任何境外图源。
 */
import { TENCENT_MAP_KEY } from '../config/mapKeys';
import { wgs84ToGcj02, type LatLon } from './geoCoordinate';

export type WalkMapParams = {
  start: LatLon;
  dest: LatLon;
  path: LatLon[];
  revealName: string;
  /** 运行时从 Worker secret 读取的 key；不传则用源码占位符（触发 SVG 降级图）。 */
  mapKey?: string;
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
  const W = 360;
  const H = 640;
  // ★ 2026-12-03 真机验收：底部留白 320 不够——「起」标记被信息卡遮一半，加大到 430。
  const scale = Math.min((W - 140) / spanX, (H - 430) / spanY, 3);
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
  const grid = Array.from({ length: 9 }, (_, i) => `<line x1="0" y1="${60 + i * 70}" x2="${W}" y2="${60 + i * 70}" stroke="rgba(255,255,255,.05)" stroke-width="1"/>`).join('') +
    Array.from({ length: 6 }, (_, i) => `<line x1="${i * 72}" y1="0" x2="${i * 72}" y2="${H}" stroke="rgba(255,255,255,.05)" stroke-width="1"/>`).join('');

  return `<svg width="100%" height="100%" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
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
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;padding:0;width:100%;height:100%;background:#0F2E50;overflow:hidden;font-family:-apple-system,"PingFang SC",sans-serif;}</style>
</head><body>${buildSchematicSvgInner(params)}</body></html>`;
}

/**
 * 腾讯静态地图 URL（★ 2026-12-03 用户：要真实地图，不要示意图）。
 * 真机 WebView 没有 WebGL 时 GL JS 不可用 → 改用静态地图 API：返回真实底图光栅图，
 * 支持标记（起/终）+ 路线折线，一张 <img> 就能显示，零 WebGL 依赖。
 * 坐标为 GCJ-02（与静态地图 API 一致）；path 降采样 ≤50 点控制 URL 长度。
 * 格式依据官方文档：markers=style|label|lat,lng|style|label|lat,lng；path=weight|color|lat,lng|...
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

function buildTencentHtml(points: number[][], key: string, startPoint: number[], destPoint: number[], fallbackSvg: string) {
  const data = safeJson(points);
  const startData = safeJson(startPoint);
  const destData = safeJson(destPoint);
  // 兜底资源内嵌进 JS 字符串：静态地图 URL（真实底图）与 SVG 示意图（最后防线）。
  const staticUrlJs = safeJson(buildTencentStaticUrl(points, key, startPoint, destPoint));
  const fallbackJs = safeJson(fallbackSvg);
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>html,body,#map{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0F2E50;}</style>
<script src="https://map.qq.com/api/gljs?v=1.exp&key=${encodeURIComponent(key)}"></script>
</head><body><div id="map"></div><script>
(function(){
  // ★ 2026-12-03 渲染链重做（用户：要真实地图不要示意图）：
  //   ① WebGL 可用 → GL JS 矢量地图（交互式）
  //   ② WebGL 不可用/脚本异常/6 秒渲染超时 → 腾讯静态地图 API 真实底图 <img>（免 WebGL）
  //   ③ 静态图加载失败（配额/网络）→ SVG 示意图（最后防线，永不空白）
  var glDone = false, svgShown = false, staticTried = false;
  function showSvg(){
    if (svgShown || glDone) return;
    svgShown = true;
    document.body.style.background = '#0F2E50';
    document.body.innerHTML = ${fallbackJs};
  }
  function useStatic(){
    if (staticTried || glDone || svgShown) return;
    staticTried = true;
    var img = new Image();
    img.onload = function(){
      if (svgShown || glDone) return;
      document.body.innerHTML = '';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      document.body.appendChild(img);
    };
    img.onerror = function(){ showSvg(); };
    img.src = ${staticUrlJs};
    setTimeout(function(){ if (!img.naturalWidth) showSvg(); }, 10000);
  }
  window.addEventListener('error', function(){ if (!glDone) useStatic(); });
  setTimeout(function(){ if (!glDone && !staticTried && !svgShown) useStatic(); }, 6000);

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
    // bottom padding 要大于底部信息卡高度（约 320px），否则起终点会被卡片盖住。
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
    // 地图叠加层全部就位 → 取消降级链
    glDone = true;
  } catch (err) {
    useStatic();
  }
})();
</script></body></html>`;
}

export function buildWalkBoxMapHtml(params: WalkMapParams) {
  const key = (params.mapKey ?? TENCENT_MAP_KEY).trim();
  const hasKey = key.length > 0 && !key.includes('Please apply');
  const gcj = params.path.map(wgs84ToGcj02);
  const points = gcj.map((p) => [p.lat, p.lon]);
  const startG = wgs84ToGcj02(params.start);
  const destG = wgs84ToGcj02(params.dest);
  return hasKey
    ? buildTencentHtml(points, key, [startG.lat, startG.lon], [destG.lat, destG.lon], buildSchematicSvgInner(params))
    : buildSchematicHtml(params);
}

export function buildWalkBoxMapSource(params: WalkMapParams) {
  return { html: buildWalkBoxMapHtml(params) };
}
