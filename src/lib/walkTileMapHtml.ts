/**
 * walkTileMapHtml —— 运动盲盒「行程地图」的**瓦片底图**渲染器（2026-12-04 新增）。
 *
 * ★ 为什么换掉「后端静态图优先」──────────────────────────────────────────────
 *   用户实锤竞品（COLMI 公版 App）能免费出真实底图，追问「它是怎么来的」。
 *   结论：竞品把**底图渲染放在手机端**（高德移动端 SDK / JS API），
 *   走的是「基础地图定位」那个大额池（个人 150 万次/月），
 *   跟会锁人的「地点搜索 200 次/日」是两个**完全独立的配额池**。
 *
 *   我们之前把 POI / 路线 / 逆地理 / 静态图**全压在后端 WebService** 上，
 *   等于把整张地图押在最窄的那个池里 —— 姿势错了，腾讯一 121 全链路瘫。
 *
 *   现在改成竞品那套同构架构：
 *     ① 底图 → 瓦片在客户端拼（零 key、零 LBS 配额、不会锁、恒 0 元）
 *     ② 轨迹 → 手机 GPS 自己采的路径（戒指不出坐标，竞品也是这样）
 *     ③ 地名 → 只在必要时走一次后端逆地理（月配额 + 网格缓存，几乎不耗）
 *
 * 为什么不用 JS 地图 SDK（高德 JS API 1.4 / 腾讯 GL JS）：
 *   · 高德 1.4 要 Canvas2D、腾讯 GL 要 WebGL —— 真机华为 P30 的 WebView 没有 WebGL
 *   · 高德 1.4.15 之后必须配 securityJsCode，明文放客户端等于半公开
 *   · 瓦片方案：纯 <img> + 标准 Web Mercator，零依赖、零密钥、零 WebGL，任何设备都跑
 *
 * 坐标口径：GPS 采的是 WGS84，OSM/Carto 瓦片也是 WGS84 → **直接投影，不需要 GCJ 偏移**。
 *   （后端静态图那条链路仍转 GCJ-02，两条链路各自内部自洽。）
 */
import { type LatLon } from './geoCoordinate';

export type TileMapParams = {
  start: LatLon;
  dest: LatLon;
  path: LatLon[];
  revealName: string;
  /** 瓦片代理前缀，形如 https://data.lunamiraring.com/v1/public/tile */
  tileBase: string;
  /** 可见地图区在 WebView 里的纵向位置（百分比）。 */
  stageTopPct?: number;
  /** 可见地图区高度（百分比）。 */
  stageHeightPct?: number;
  /** 初始缩放级别；不传则按包围盒自动算。 */
  zoom?: number;
};

function safeJson(value: unknown) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * 依据起点/终点/轨迹的包围盒，算一个能装下全部点的 zoom。
 * 逻辑与高德静态图的服务端 estimateZoom 同源，但用 Web Mercator 的像素比例。
 */
function autoZoom(points: LatLon[], viewportW: number, viewportH: number): number {
  if (!points.length) return 15;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const midLat = (minLat + maxLat) / 2;
  const cosLat = Math.max(Math.cos((midLat * Math.PI) / 180), 0.01);
  const spanX = Math.max((maxLng - minLng) * 111320 * cosLat, 40);
  const spanY = Math.max((maxLat - minLat) * 110540, 40);
  // ★ 留白：起/终标记半径 11px + 文字高 16px + 安全边 18px ≈ 46px。
  //   0.78/0.72 的比例会让终点贴着画面边缘（真机实锤），这里改用绝对像素留白。
  const PAD_PX = 52;
  const usableW = Math.max(viewportW - PAD_PX * 2, 120);
  const usableH = Math.max(viewportH - PAD_PX * 2, 120);
  // 156543.03392 = 赤道上 z=0 时一个世界像素的米数
  const zx = Math.log2((156543.03392 * cosLat) / (spanX / usableW));
  const zy = Math.log2(156543.03392 / (spanY / usableH));
  const z = Math.floor(Math.min(zx, zy));
  if (!Number.isFinite(z)) return 15;
  return Math.max(3, Math.min(18, z));
}

/**
 * 生成瓦片地图 HTML。
 * 结构：
 *   #stage  → 可见地图区（定位用）
 *     #tileLayer  → 瓦片 <img> 网格（transform: translate 平移）
 *     #routeSvg   → GPS 轨迹 polyline + 起终点标记 + 标签
 *     #attrib     → 底图归因（OSM / CARTO 要求标注，不能省）
 */
export function buildTileMapHtml(params: TileMapParams) {
  const stageTopPct = params.stageTopPct ?? 11.8;
  const stageHeightPct = params.stageHeightPct ?? 60;

  const pts = params.path.length > 0 ? params.path : [params.start, params.dest];
  const allPts = [params.start, params.dest, ...pts];
  // 初始 zoom 先按 360×640 的典型视口估算；运行时脚本会按真实尺寸再校正一次
  const initZoom = params.zoom ?? autoZoom(allPts, 360, 640);
  const centerLat = (Math.min(...allPts.map((p) => p.lat)) + Math.max(...allPts.map((p) => p.lat))) / 2;
  const centerLon = (Math.min(...allPts.map((p) => p.lon)) + Math.max(...allPts.map((p) => p.lon))) / 2;

  const routeData = safeJson(pts.map((p) => [p.lat, p.lon]));
  const startData = safeJson([params.start.lat, params.start.lon]);
  const destData = safeJson([params.dest.lat, params.dest.lon]);
  const tileBase = safeJson(params.tileBase.replace(/\/$/, ''));
  const nameData = safeJson(params.revealName || '目的地');

  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0F2E50;
  font-family:-apple-system,"PingFang SC",sans-serif;-webkit-user-select:none;user-select:none;}
#stage{position:absolute;left:0;right:0;top:${stageTopPct}%;height:${stageHeightPct}%;overflow:hidden;
  background:#E9EEE8;touch-action:none;}
#tileLayer{position:absolute;left:0;top:0;width:0;height:0;will-change:transform;}
#tileLayer img{position:absolute;width:256px;height:256px;display:block;}
#routeSvg{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;}
#attrib{position:absolute;right:0;bottom:0;padding:2px 5px;font-size:9px;color:#5A6570;
  background:rgba(255,255,255,.72);border-top-left-radius:4px;pointer-events:none;}
#badge{position:absolute;left:8px;top:8px;padding:3px 8px;border-radius:11px;font-size:10px;
  color:#1B2240;background:rgba(255,255,255,.86);pointer-events:none;}
</style>
</head><body>
<div id="stage">
  <div id="tileLayer"></div>
  <svg id="routeSvg"></svg>
  <div id="badge">这一程</div>
  <div id="attrib">© OpenStreetMap contributors</div>
</div>
<script>
(function(){
  var TILE=256;
  var stage=document.getElementById('stage');
  var layer=document.getElementById('tileLayer');
  var svg=document.getElementById('routeSvg');
  var ROUTE=${routeData};
  var START=${startData};
  var DEST=${destData};
  var BASE=${tileBase};
  var NAME=${nameData};
  var zoom=${initZoom};
  var center={lat:${centerLat},lon:${centerLon}};
  var vw=0,vh=0;
  var tilesLoaded=0, tilesFailed=0;
  var failedReported=false;
  var hasRoute=ROUTE&&ROUTE.length>=2;

  function proj(lat,lon,z){
    var n=Math.pow(2,z);
    var xt=(lon+180)/360*n;
    var s=Math.sin(lat*Math.PI/180);
    var yt=(0.5-Math.log((1+s)/(1-s))/(4*Math.PI))*n;
    return [xt*TILE, yt*TILE];
  }
  function unproj(px,py,z){
    var n=Math.pow(2,z);
    var xt=px/TILE/n;
    var yt=py/TILE/n;
    var lon=xt*360-180;
    var t=Math.PI*(1-2*yt);
    var lat=180/Math.PI*Math.atan(0.5*(Math.exp(t)-Math.exp(-t)));
    return {lat:lat,lon:lon};
  }

  function routePixel(){
    // 返回相对 stage 左上角（中心对齐）的像素坐标
    var c=proj(center.lat,center.lon,zoom);
    var out=[];
    for(var i=0;i<ROUTE.length;i++){
      var p=proj(ROUTE[i][0],ROUTE[i][1],zoom);
      out.push([p[0]-c[0]+vw/2, p[1]-c[1]+vh/2]);
    }
    return out;
  }
  function markerPixel(pt){
    var c=proj(center.lat,center.lon,zoom);
    var p=proj(pt[0],pt[1],zoom);
    var x=p[0]-c[0]+vw/2, y=p[1]-c[1]+vh/2;
    // 起终点必须完整可见：标记半径 11 + 文字 16 + 边距 10 → 夹进可视区
    var M=16;
    if(x<M) x=M; if(x>vw-M) x=vw-M;
    if(y<M) y=M; if(y>vh-M) y=vh-M;
    return [x,y];
  }

  // ★ 按真实视口算 zoom（与 TS 侧 autoZoom 同算法，但必须在页面里独立实现，
  //   否则生成的 JS 里引用不到 TS 函数 → ReferenceError → 按视口的适配静默失效）。
  function autoZoom(pts, w, h){
    if(!pts.length) return 15;
    var minLat=1e9,maxLat=-1e9,minLng=1e9,maxLng=-1e9;
    for(var i=0;i<pts.length;i++){
      if(pts[i][0]<minLat)minLat=pts[i][0];
      if(pts[i][0]>maxLat)maxLat=pts[i][0];
      if(pts[i][1]<minLng)minLng=pts[i][1];
      if(pts[i][1]>maxLng)maxLng=pts[i][1];
    }
    var midLat=(minLat+maxLat)/2;
    var cosLat=Math.max(Math.cos(midLat*Math.PI/180),0.01);
    var spanX=Math.max((maxLng-minLng)*111320*cosLat,40);
    var spanY=Math.max((maxLat-minLat)*110540,40);
    var PAD=52;
    var usableW=Math.max(w-PAD*2,120);
    var usableH=Math.max(h-PAD*2,120);
    var zx=Math.log2((156543.03392*cosLat)/(spanX/usableW));
    var zy=Math.log2(156543.03392/(spanY/usableH));
    var z=Math.floor(Math.min(zx,zy));
    if(!isFinite(z)) return 15;
    return Math.max(3,Math.min(18,z));
  }

  function drawRoute(){
    if(!hasRoute){ svg.innerHTML=''; return; }
    var pts=routePixel();
    var d='';
    for(var i=0;i<pts.length;i++){
      d+=(i===0?'M':'L')+pts[i][0].toFixed(1)+','+pts[i][1].toFixed(1);
    }
    var s=markerPixel(START), e=markerPixel(DEST);
    svg.setAttribute('viewBox','0 0 '+vw+' '+vh);
    svg.setAttribute('width',vw); svg.setAttribute('height',vh);
    var parts='';
    // 轨迹：白色描边 + 深蓝主线（跟竞品绿线不同，但同样清晰）
    parts+='<path d="'+d+'" fill="none" stroke="rgba(255,255,255,.9)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>';
    parts+='<path d="'+d+'" fill="none" stroke="#1B2240" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>';
    // 起点
    parts+='<circle cx="'+s[0].toFixed(1)+'" cy="'+s[1].toFixed(1)+'" r="11" fill="#FFFFFF" stroke="#1B2240" stroke-width="3"/>';
    parts+='<text x="'+s[0].toFixed(1)+'" y="'+(s[1]+4).toFixed(1)+'" text-anchor="middle" font-size="13" font-weight="600" fill="#1B2240">起</text>';
    // 终点
    parts+='<circle cx="'+e[0].toFixed(1)+'" cy="'+e[1].toFixed(1)+'" r="11" fill="#FFFFFF" stroke="#1B2240" stroke-width="3"/>';
    parts+='<text x="'+e[0].toFixed(1)+'" y="'+(e[1]+4).toFixed(1)+'" text-anchor="middle" font-size="13" font-weight="600" fill="#1B2240">终</text>';
    // 标签：贴近画面边缘时自动翻到另一侧，避免被裁掉
    function label(x, y, text) {
      var above = y - 16 > 14;
      var ty = above ? (y - 16) : (y + 26);
      return '<text x="'+x.toFixed(1)+'" y="'+ty.toFixed(1)+'" text-anchor="middle" font-size="11" '+
        'fill="#1B2240" stroke="#FFFFFF" stroke-width="3" paint-order="stroke">'+escapeHtml(text)+'</text>';
    }
    parts+=label(s[0],s[1],'出发');
    parts+=label(e[0],e[1],NAME);
    svg.innerHTML=parts;
  }

  function escapeHtml(s){
    return String(s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }

  function renderTiles(){
    layer.innerHTML='';
    tilesLoaded=0; tilesFailed=0;
    var c=proj(center.lat,center.lon,zoom);
    var originX=c[0]-vw/2, originY=c[1]-vh/2;
    var tx0=Math.floor(originX/TILE), tx1=Math.floor((originX+vw)/TILE);
    var ty0=Math.floor(originY/TILE), ty1=Math.floor((originY+vh)/TILE);
    var maxN=Math.pow(2,zoom);
    var frag=document.createDocumentFragment();
    for(var x=tx0;x<=tx1;x++){
      if(x<0||x>=maxN) continue;
      for(var y=ty0;y<=ty1;y++){
        if(y<0||y>=maxN) continue;
        (function(x,y,ox,oy){
          var img=document.createElement('img');
          img.src=BASE+'/'+zoom+'/'+x+'/'+y+'.png';
          img.style.left=(x*TILE-originX)+'px';
          img.style.top=(y*TILE-originY)+'px';
          img.onload=function(){
            tilesLoaded++;
            // 通知宿主：瓦片底图可用 → 宿主不必再花配额去取静态图
            if(tilesLoaded===1 && window.ReactNativeWebView){
              try{ window.ReactNativeWebView.postMessage(JSON.stringify({type:'tileReady'})); }catch(e){}
            }
          };
          img.onerror=function(){
            tilesFailed++;
            if(tilesFailed>=3 && !failedReported){
              failedReported=true;
              // 通知宿主：瓦片全挂 → 宿主去取后端静态图兜底（会消耗一次 LBS 配额）
              if(window.ReactNativeWebView){
                try{ window.ReactNativeWebView.postMessage(JSON.stringify({type:'tileFail'})); }catch(e){}
              }
              if(window.__miraTileFail) window.__miraTileFail();
            }
          };
          frag.appendChild(img);
        })(x,y,originX,originY);
      }
    }
    layer.appendChild(frag);
  }

  function layout(){
    var r=stage.getBoundingClientRect();
    vw=Math.max(1,Math.round(r.width));
    vh=Math.max(1,Math.round(r.height));
    svg.setAttribute('viewBox','0 0 '+vw+' '+vh);
    svg.setAttribute('width',vw); svg.setAttribute('height',vh);
  }

  // QA 观测钩子：无头浏览器里读当前 zoom / 中心点，用来验证「单击放大」「拖动平移」
  window.__miraMapState=function(){ return {zoom:zoom, center:{lat:center.lat,lon:center.lon}, vw:vw, vh:vh}; };

  function redraw(){
    layout();
    renderTiles();
    drawRoute();
  }

  // ── 交互：单指拖动平移 + 双指捏合缩放 + **单击放大** ──
  var dragging=false, lastX=0, lastY=0;
  var pinchStartDist=0, pinchStartZoom=0, pinchCenter=null;
  var tapStart=null, tapMoved=0, lastTouchAt=0;
  function dist(t){ return Math.hypot(t[0].clientX-t[1].clientX, t[0].clientY-t[1].clientY); }
  function mid(t){ return [(t[0].clientX+t[1].clientX)/2,(t[0].clientY+t[1].clientY)/2]; }

  /**
   * ★ 2026-12-04（用户：「地图点击以后能不能放大？点击就放大」）：单击放大，
   *   并以点击点为锚（点击处的内容保持在原位，不是整张图突然放大到别处）。
   *   缩放等级上限 18（再往上 OSM 瓦片没有更细的层级）。
   */
  function zoomInAt(clientX, clientY){
    if(zoom>=18) return;
    var rect=stage.getBoundingClientRect();
    var px=clientX-rect.left, py=clientY-rect.top;
    var anchor=unproj(px, py, zoom);          // 点击点的地理坐标（当前 zoom）
    zoom=zoom+1;
    var c=proj(center.lat,center.lon,zoom);
    var ap=proj(anchor.lat,anchor.lon,zoom);
    center=unproj(c[0]+(px-ap[0]), c[1]+(py-ap[1]), zoom);
    redraw();
  }

  stage.addEventListener('touchstart',function(e){
    lastTouchAt=Date.now();
    if(e.touches.length===1){
      dragging=true; lastX=e.touches[0].clientX; lastY=e.touches[0].clientY;
      tapStart={x:e.touches[0].clientX, y:e.touches[0].clientY, t:Date.now()};
      tapMoved=0;
    } else if(e.touches.length===2){
      dragging=false; tapStart=null;
      pinchStartDist=dist(e.touches); pinchStartZoom=zoom;
      pinchCenter=mid(e.touches);
    }
  },{passive:true});

  stage.addEventListener('touchmove',function(e){
    if(e.touches.length===1 && dragging){
      var dx=e.touches[0].clientX-lastX;
      var dy=e.touches[0].clientY-lastY;
      lastX=e.touches[0].clientX; lastY=e.touches[0].clientY;
      tapMoved=tapMoved+Math.abs(dx)+Math.abs(dy);
      var c=proj(center.lat,center.lon,zoom);
      var p=unproj(c[0]-dx, c[1]-dy, zoom);
      center=p;
      redraw();
      e.preventDefault();
    } else if(e.touches.length===2 && pinchStartDist>0){
      var d=dist(e.touches);
      if(d>0){
        var nz=Math.max(3,Math.min(18,Math.round(pinchStartZoom+Math.log2(d/pinchStartDist))));
        if(nz!==zoom){ zoom=nz; redraw(); }
      }
      e.preventDefault();
    }
  },{passive:false});

  stage.addEventListener('touchend',function(e){
    if(e.touches.length===0){
      dragging=false; pinchStartDist=0;
      // 单击判定：手指几乎没移动 + 按下时长短 → 视为「点击放大」
      if(tapStart && tapMoved<12 && (Date.now()-tapStart.t)<400){
        zoomInAt(tapStart.x, tapStart.y);
      }
      tapStart=null;
    }
  },{passive:true});

  // 桌面/无头浏览器预览走 mouse click；真机上 touchend 已处理过 → 用时间戳去重
  stage.addEventListener('click',function(e){
    if(Date.now()-lastTouchAt<800) return;
    zoomInAt(e.clientX, e.clientY);
  });

  // ★ 首次渲染就按「真实视口」算 zoom —— 不能信 TS 侧按假想尺寸（360×640）算的值：
  //   WebView 实际尺寸由布局决定，可能与假想值差很多（无头浏览器实测 500×553），
  //   用错 zoom 会让起终点被挤出画面。
  layout();
  var z0=autoZoom([START,DEST].concat(ROUTE), vw, vh);
  if(z0!==zoom) zoom=z0;
  redraw();
  // 视口尺寸可能在字体加载/布局稳定后才最终确定 → 延迟再校准一次
  setTimeout(function(){
    layout();
    var z2=autoZoom([START,DEST].concat(ROUTE), vw, vh);
    if(z2!==zoom){ zoom=z2; redraw(); }
  }, 400);
})();
</script>
</body></html>`;
}
