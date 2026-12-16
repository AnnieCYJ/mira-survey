/**
 * WalkBoxScreen —— 运动盲盒（2026-12-01，用户点名参考日本 App「Dokoka」玩法）
 *
 * 玩法（Dokoka 同款口径）：
 *   ① 出发前选一个步行距离（1/2/3/5 km）；
 *   ② 系统在你周围随机方向、该距离处落一个目的地——不显示地图、不告诉你终点是哪；
 *      ★ 2026-12-02（用户：「目的地最好是店/公园这种地址，不要坐标」）：
 *      落盒前先搜真实 POI（公园/便利店/咖啡/超市/书店…），目的地钉在真实地点门口，
 *      揭晓显示店名/地名 + 地址；搜索失败回退随机落点 + 逆地理取名链路。
 *   ③ 屏幕上只有一个箭头 + 剩余距离，你自己选路走；
 *   ④ 距目的地 30 米内提示「到了」，揭晓目的地名称。
 *   ⑤ 「今天就到这里」：没走到也揭晓 + 记录本次走了多远（过程本身值得留念）。
 *
 * 技术口径（MVP）：
 *   - 定位：@react-native-community/geolocation（走系统 LocationManager）。
 *     ★ 不用 expo-location 的定位 API——首版真机冒烟实锤：这台华为的 GMS fused provider
 *     请求悬空（dumpsys location 无注册、无回调、无报错），国产华为无完整 GMS 不可依赖。
 *     expo-location 仅保留 requestForegroundPermissionsAsync（权限弹窗，不依赖 GMS，已验证可用）。
 *   - 指南针：★ 2026-12-03 倾斜补偿罗盘（accel+mag 旋转矩阵，lib/compass.ts 可单测）
 *     + GPS 航迹向融合（走起来以实际移动方向为准）+ ±180° 解卷绕/低通。
 *     旧 atan2 平持近似已废弃（用户实锤：手机一立/一晃箭头就指错方向）。
 *   - 目的地 = 真实 POI（Worker → Overpass/Nominatim 周边搜，友好品类）优先，随机落点回退；
 *     直线距离 ≈ 所选档位（步行路线距离按路线实际长度计）。
 *   - 目的地名称：★ 降级链 = POI 名 → BFF 逆地理（Nominatim + D1 缓存）→ 方位描述
 *     → 方位描述「出发点东北方向 约2.1公里处」；不再显示裸坐标（用户吐槽实锤）。
 *   - 不做认知反馈/评分，只报事实（剩余/已走/用时）——与 Mira 产品铁律一致。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, StatusBar, Animated, Image, useWindowDimensions, ScrollView,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { WebView } from 'react-native-webview';
import Geolocation from '@react-native-community/geolocation';
import { Magnetometer, Accelerometer } from 'expo-sensors';
import * as Location from 'expo-location';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation } from '@react-navigation/native';
import CalmHero, { calmPageGradient } from '../components/calm/CalmHero';
import GlassCTA, { glassText } from '../components/GlassCTA';
import { theme } from '../theme/theme';
import { markWalkDone, walkSessionQualifies } from '../data/microTasks';
// ★ 2026-12-06 FB-09：结算结果写首页「刚走完的一程」小卡
import { writeWalkLastResult } from '../data/walkLastResultStore';
// ★ 路网导航：箭头按步行路网路线指（Worker → Valhalla pedestrian 真实步行路线），不再隔马路/栏杆指直线
import { fetchWalkingRoute, type WalkRoute, type RouteStep, type RoutePoint } from '../lib/walkRoute';
import { fetchNearbyPoi, type WalkPoi } from '../lib/walkPoi';
// ★ 2026-12-03 箭头修复：倾斜补偿罗盘 + ±180° 解卷绕（旧 atan2 平持近似手机一立就偏飞）
import { headingFromTilt, smoothHeading, type Vec3 } from '../lib/compass';
// ★ 取名兜底：BFF 逆地理（Nominatim + D1 网格缓存）。
//   注：Nominatim 在**本机**会被代理挡住，但 Worker 边缘节点完全通 —— 判断可用性必须在边缘测。
import { bffWalkReverse, bffWalkStaticMap, WALK_TILE_BASE } from '../lib/walkBff';
// ★ 2026-12-02 首页联动：walking 期间广播会话心跳，TodayScreen 显示「正在运动中」
import { walkSessionStart, walkSessionStop, walkSessionHeartbeat } from '../data/walkSessionStore';
import { buildWalkBoxMapSource } from '../lib/walkBoxMapHtml';
import { getMapKey, isRemoteMapKey } from '../lib/mapKeyRemote';
// ★ 2026-12-06：目的地打卡（拍照/笔记）+ 打卡日历入口
import WalkCheckInSheet from '../components/WalkCheckInSheet';
import {
  ensureWalkCheckInsLoaded, checkInsOn, walkDayKeyOf,
  subscribeWalkCheckIns, type WalkCheckIn,
} from '../data/walkCheckInStore';
// ★ 2026-12-04 结果页中段指标：心率取戒指实时流，步数/热量取戒指当日归档差值
import { useRingState } from '../hooks/useRingState';
import {
  deriveWalkMetrics, ringActivitySnapshot, diffActivity, avgHrOf, walkDayKey,
} from '../lib/walkStats';
import type { LatLon } from '../lib/geoCoordinate';

/* ── 几何工具：haversine 距离 / direct 落点 / 方位角（WGS84 球近似，散步精度足够）── */
const R_EARTH = 6371008.8;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const dφ = toRad(b.lat - a.lat);
  const dλ = toRad(b.lon - a.lon);
  const s =
    Math.sin(dφ / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dλ / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}

function destinationPoint(lat: number, lon: number, bearingDeg: number, distM: number) {
  const δ = distM / R_EARTH;
  const θ = toRad(bearingDeg);
  const φ1 = toRad(lat);
  const λ1 = toRad(lon);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 =
    λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: toDeg(φ2), lon: ((toDeg(λ2) + 540) % 360) - 180 };
}

function bearingDeg(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const φ1 = toRad(a.lat);
  const φ2 = toRad(b.lat);
  const dλ = toRad(b.lon - a.lon);
  return (toDeg(Math.atan2(Math.sin(dλ) * Math.cos(φ2), Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(dλ))) + 360) % 360;
}

/* ── 2026-12-03 方位描述（取名最后一级兜底，彻底替换裸坐标展示）── */
const DIR_NAMES = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
function dirName(bearing: number) {
  return DIR_NAMES[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
}
function fmtKm(m: number) {
  return m >= 1000 ? `约${(m / 1000).toFixed(1)}公里` : `约${Math.round(m)}米`;
}

/* ── ★ 2026-12-04 路网转向提示 ──────────────────────────────────────────────
 * 后端已把各厂商的转向语义统一成 modifier 枚举 + 中文 instruction，
 * 这里只负责翻译成一句人话 + 一个方向图标。
 */
const MODIFIER_CN: Record<string, string> = {
  left: '左转',
  right: '右转',
  'slight-left': '稍向左',
  'slight-right': '稍向右',
  'sharp-left': '急左转',
  'sharp-right': '急右转',
  uturn: '掉头',
  straight: '直行',
  roundabout: '进环岛',
};

/** modifier → 方向图标（纯文本符号，避免为 8 个方向各引一张图） */
const MODIFIER_GLYPH: Record<string, string> = {
  left: '↰',
  right: '↱',
  'slight-left': '↖',
  'slight-right': '↗',
  'sharp-left': '⤴',
  'sharp-right': '⤵',
  uturn: '↺',
  straight: '↑',
  roundabout: '↻',
};

/**
 * 把转向步骤挂到路线折线的点上。
 * 步骤坐标本身就落在路线上（转向点），取最近的折线点作为「这一步在路线的第几个点」，
 * 并记下它沿路线的累计里程（米）——转向判定用里程，不用「最近点下标」。
 */
function mapTurnStepsToRoute(
  steps: RouteStep[],
  pts: RoutePoint[],
  cum: number[],
): Array<{ step: RouteStep; routeIdx: number; s: number }> {
  const out: Array<{ step: RouteStep; routeIdx: number; s: number }> = [];
  if (!steps.length || pts.length < 2) return out;
  for (const s of steps) {
    if (s.type !== 'turn' && s.type !== 'roundabout') continue;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = haversine(s, pts[i]);
      if (d < bestD) { bestD = d; best = i; }
    }
    out.push({ step: s, routeIdx: best, s: cum[best] ?? 0 });
  }
  return out;
}

/** 路线折线各点的累计里程（cum[0]=0） */
function cumulativeDistances(pts: RoutePoint[]): number[] {
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + haversine(pts[i - 1], pts[i]));
  }
  return cum;
}

/**
 * ★ 2026-12-04：把人投影到路线折线上，返回「沿路里程 s」（米）。
 *
 * 为什么不用「最近路点下标」：真实步行路线会有**折返**（例如「向左掉头进入金田路」，
 * 折返段会沿着同一条街走回去）。用「离 pts[idx] < 20m 就前进」的规则，
 * 指针在折返段会直接卡死 —— 表现为转向提示永远停在第一个转向、距离越走越远。
 * 沿路里程是按折线顺序参数化的，穿过折返段也继续往前长（配合单调钳制）。
 */
function projectOnRoute(
  p: RoutePoint,
  pts: RoutePoint[],
): { s: number; offM: number; proj: RoutePoint } {
  let bestS = 0;
  let bestD = Infinity;
  let bestProj: RoutePoint = pts[0] ?? p;
  let cum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const segLen = haversine(a, b);
    // 平面近似投影到线段（短线段足够准，误差 < 1m）
    const latScale = Math.cos(toRad((a.lat + b.lat) / 2));
    const mx = (b.lon - a.lon) * latScale;
    const my = b.lat - a.lat;
    const px = (p.lon - a.lon) * latScale;
    const py = p.lat - a.lat;
    const len2 = mx * mx + my * my;
    let t = len2 > 0 ? (px * mx + py * my) / len2 : 0;
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    const proj = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
    const d = haversine(p, proj);
    if (d < bestD) { bestD = d; bestS = cum + segLen * t; bestProj = proj; }
    cum += segLen;
  }
  // ★ 2026-12-06（用户反馈 FB-04）：垂距 offM 用于偏航判定；proj 是回到路线的指引点
  return { s: bestS, offM: bestD, proj: bestProj };
}

/** ★ 2026-12-06 FB-03：转向步骤一旦走过就消费掉，不许因为 GPS 投影卡住而一直显示同一条 */
function turnKey(t: { routeIdx: number; s: number }): string {
  return `${t.routeIdx}:${Math.round(t.s)}`;
}

/**
 * ★ 2026-12-04：算出「下一个该拐哪 + 还有多远」。
 *
 * 抽成独立函数的原因：**落盒那一刻人往往站着不动**，
 * 而 onFix 只在定位有变化时才触发（distanceFilter=8m），
 *   → 站着不动就永远算不出转向点 → 转向提示卡一直不显示。
 *   所以落盒成功后要立刻调一次本函数，让用户马上看到「先往哪走」。
 *
 * @param p       当前 GPS 点
 * @param route   路线（含 pts）
 * @param turns   已挂载到路线里程的转向步骤（按 s 升序）
 * @param sRef    沿路里程（单调不减，内部钳制）
 * @returns       { remainM, next, dTurn } —— next 为 null 表示已无转向（箭头指终点）
 */
function computeTurnHint(
  p: RoutePoint,
  route: WalkRoute,
  turns: Array<{ step: RouteStep; routeIdx: number; s: number }>,
  sRef: { current: number },
  routeLen: number,
  passedRef: Set<string>,
  gpsHead: number | null,
) {
  const projResult = projectOnRoute(p, route.pts);
  // 单调钳制：GPS 抖动 / 折返重叠段不许把里程往回拉
  if (projResult.s > sRef.current) sRef.current = projResult.s;
  const s = sRef.current;
  const remain = Math.max(0, routeLen - s);
  // ★ 2026-12-06 FB-02/FB-03：
  //   ① 走过转向点 12m（原 25m 太钝 → 用户「转过去走了一段才更新」）就消费掉这条
  //   ② GPS 航迹向已经明显偏离该转向的出口方向（>100°）且人在转向点 50m 内 → 认定已转过，提前消费
  //      —— 解决「已经右转完、后面该直行了，还一直显示右转」
  const PASS_M = 12;
  for (const t of turns) {
    const key = turnKey(t);
    if (passedRef.has(key)) continue;
    const passedByS = s >= t.s - PASS_M;
    let passedByHeading = false;
    if (!passedByS && gpsHead != null && t.step.bearing != null && Number.isFinite(t.step.bearing)) {
      const d = haversine(p, t.step);
      if (d <= 50) {
        const diff = Math.abs(((gpsHead - t.step.bearing + 540) % 360) - 180);
        passedByHeading = diff > 100;
      }
    }
    if (passedByS || passedByHeading) passedRef.add(key);
  }
  let next: { step: RouteStep; routeIdx: number; s: number } | null = null;
  for (const t of turns) {
    if (passedRef.has(turnKey(t))) continue;
    next = t; break; // turns 已按 s 升序挂载，第一条未消费的就是「下一个该拐的」
  }
  return {
    remainM: remain,
    next,
    dTurn: next ? Math.max(0, next.s - s) : 0,
    offM: projResult.offM,
    proj: projResult.proj,
  };
}

/** 转向提示文案：优先用后端给的中文 instruction（自然），否则用 modifier + 路名拼 */
function turnTitle(s: RouteStep): string {
  const cn = MODIFIER_CN[s.modifier] || '沿路前行';
  const raw = String(s.instruction || '').trim().replace(/[。.．]\s*$/, '');
  const name = String(s.name || '').trim();

  // ★ 泛称路名优化：「左转进入步道」→「左转，走步道」
  //   注意：Valhalla 在没有正式路名时，泛称只出现在 **instruction** 里（name 为空串），
  //   所以要同时检查 name 和 instruction 的尾部。
  const GENERIC = '步道|小路|人行道|道路|街道|巷|通道|便道';
  const genericName = new RegExp(`^(?:${GENERIC})$`).test(name);
  const genericTail = new RegExp(`(?:进入|走|沿)\\s*(?:${GENERIC})$`).test(raw);
  if (genericName || genericTail) {
    const g = genericName ? name : (raw.match(new RegExp(`(?:进入|走|沿)\\s*(${GENERIC})$`))?.[1] || '路');
    const dir = /左转/.test(raw) ? '左转' : /右转/.test(raw) ? '右转' : /掉头/.test(raw) ? '掉头' : cn;
    return `${dir}，走${g}`;
  }
  // Valhalla 的 instruction 是长句（"向左掉头进入金田路。"），一行放不下 → 改用「方向 + 路名」
  if (raw && raw.length <= 14) return raw;
  return name ? `${cn}进入${name}` : cn.slice(0, 14);
}

/* ── 到达阈值：Dokoka 同款 30 米（GPS 精度 ±10~30 m，MVP 接受）── */
const ARRIVE_M = 30;
const DIST_OPTS = [1, 2, 3, 5]; // km

/** ★ 2026-12-03 QA：dev/walkmap 深链种子开关（AuthGate 置位 → 本屏挂载时种假会话开地图页）
 *  ★ 2026-12-04 QA：dev/walkresult 深链种子开关（同上，直接开一页式结果页） */
export const walkboxQa = {
  openMapWithSeed: false,
  openResultWithSeed: false,
  openResultQuitWithSeed: false,
  /**
   * ★ 2026-12-04 QA 深链 dev/walklive：走**真实**落盒流程。
   *   与 walkmap/walkresult 的区别 —— 这三个注入的是假会话/假指标，
   *   而 walklive 会真正调用：
   *     · 真实手机 GPS 定位
   *     · 真实免费 POI 搜索（Worker → Overpass/Nominatim）
   *     · 真实免费步行路线（Worker → Valhalla pedestrian）
   *     · 真实转向步骤（用于验证「以走路路线为准的转向箭头」）
   *   目的：验证「全免费链路」在真机上确实跑通，且不消耗任何付费配额。
   */
  openLive: false,
  /** ★ 2026-12-06 QA：dev/walklive?km=1 指定落盒档位（0 = 用用户所选默认档） */
  qaKm: 0,
};

type Phase = 'setup' | 'waiting' | 'walking' | 'arrived' | 'quit' | 'map' | 'denied';

// 终点地图的几何常量（与下面 styles.mapTop / styles.mapCard 对应）
// mapTop：top 58 + 高 34 → 底部在 92
// mapCard：bottom 20 + 内容高度约 210 → 顶部在 win.height - 232
const MAP_TOP_PX = 92;
const MAP_CARD_PX = 232;

function fmtBig(m: number) {
  return m >= 1000 ? (m / 1000).toFixed(2) : String(Math.round(m));
}
function fmtUnit(m: number) {
  return m >= 1000 ? '还剩这么远（km）' : '还剩这么远（m）';
}
function fmtClock(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * 结果页数据格：label（上）/ value（中）/ unit（下）。
 * value 为 null → 显示「—」：拿不到就明说没有，绝不用 0 或估算值糊弄。
 */
function MetricCell({ label, value, unit }: { label: string; value: string | null; unit?: string }) {
  return (
    <View style={styles.mCell}>
      <Text style={styles.mLabel}>{label}</Text>
      <Text style={styles.mValue}>{value ?? '—'}</Text>
      {unit ? <Text style={styles.mUnit}>{unit}</Text> : null}
    </View>
  );
}

export default function WalkBoxScreen() {
  const navigation = useNavigation<any>();
  const [phase, setPhase] = useState<Phase>('setup');
  const [pickKm, setPickKm] = useState(2);
  // ★ 2026-12-06 FB-07：往返环线 —— 选 2km 则 1km 到目的地、1km 走回出发点
  const [loopMode, setLoopMode] = useState(false);
  const loopActiveRef = useRef(false); // 本次落盒是否环线（结果页文案用）
  const [deniedOnce, setDeniedOnce] = useState(false);

  // ★ 2026-12-06 目的地打卡：结果页「在这里打卡」+「已经来这儿打卡」+ 日历入口
  const [checkInSheetOpen, setCheckInSheetOpen] = useState(false);
  const [todayCheckIns, setTodayCheckIns] = useState<WalkCheckIn[]>([]);
  useEffect(() => {
    void ensureWalkCheckInsLoaded().then(() => setTodayCheckIns(checkInsOn(walkDayKeyOf(Date.now()))));
    return subscribeWalkCheckIns(() => setTodayCheckIns(checkInsOn(walkDayKeyOf(Date.now()))));
  }, []);

  // 盲盒状态
  const destRef = useRef<{ lat: number; lon: number } | null>(null);
  // ★ 2026-12-02 真实地名目的地：种盒时搜到的 POI（揭晓直接用它的名字/地址）
  const destPoiRef = useRef<WalkPoi | null>(null);
  // 行程地图：出发点 + 逐点记录的真实轨迹（WGS84，展示时再转 GCJ-02）
  const startRef = useRef<LatLon | null>(null);
  const pathRef = useRef<LatLon[]>([]);
  const resultPhaseRef = useRef<'arrived' | 'quit'>('arrived');
  const [remainM, setRemainM] = useState(0);
  const [walkedM, setWalkedM] = useState(0);
  const walkedRef = useRef(0); // 实时累计距离（ref：供距离+用时双条件校验，避免 setState updater 里读旧值）
  const walkDoneMarkedRef = useRef(false); // 本次行程是否已写过「今日走路完成」，避免每次定位重复写
  const [targetM, setTargetM] = useState(0);
  const [revealName, setRevealName] = useState<string | null>(null);
  const [revealSub, setRevealSub] = useState<string | null>(null);
  const [locErr, setLocErr] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  // ★ 2026-12-04 终点地图的底图来源（两层，客户端都不碰地图厂商 key）：
  //   ① 瓦片底图（WALK_TILE_BASE，Worker 代理免 key 瓦片源）—— 主路径，真实底图 + 可拖动缩放
  //   ② 后端静态图（Worker 取图 + D1 缓存）—— 兜底，静态快照
  const [staticMapUrl, setStaticMapUrl] = useState<string | null>(null);
  /** 瓦片底图是否已确认失败（true → 才去取耗配额的静态图兜底） */
  const [tileFailed, setTileFailed] = useState(false);

  // ★ 2026-12-04 结果页中段指标（竞品只有 GPS+计步器，我们多一个戒指心率）：
  //   心率 —— 步行期间采戒指实时 HR 的样本点，结束时求均值（<2 个点不给值）。
  //   步数 / 热量 —— 步行开始与结束时各取一次戒指当日累计值，做差得到「本次」增量。
  //   拿不到基线就显示「—」，不猜、不用 0 冒充。
  const ring = useRingState();
  const ringRef = useRef(ring);
  useEffect(() => { ringRef.current = ring; }, [ring]);
  const liveHr = ring.metrics?.hr ?? null;
  const hrSamplesRef = useRef<number[]>([]);
  const ringBaseRef = useRef<{ steps: number | null; kcal: number | null } | null>(null);
  const [walkAvgHr, setWalkAvgHr] = useState<number | null>(null);
  const [walkSteps, setWalkSteps] = useState<number | null>(null);
  const [walkKcal, setWalkKcal] = useState<number | null>(null);

  // 指南针箭头：rotate 弹簧过渡（同行动页叠牌 rotDeg 插值法）
  const rot = useRef(new Animated.Value(0)).current;
  const rotDeg = rot.interpolate({ inputRange: [-360, 360], outputRange: ['-360deg', '360deg'] });
  const headingRef = useRef<number | null>(null);
  // ★ 2026-12-03 箭头修复三件套：
  //   ① 倾斜补偿罗盘（accel 定重力 + mag 定北向，手机怎么拿都指对）
  //   ② ±180° 解卷绕 + 低通（弹簧不再绕远路转大圈、不再抖）
  //   ③ GPS 航迹向融合（走起来时「实际移动方向」比罗盘可信，箭头立刻跟随人走的方向）
  const accelRef = useRef<Vec3 | null>(null);
  const accelSubRef = useRef<{ remove: () => void } | null>(null);
  const headSmoothRef = useRef<number | null>(null); // 平滑连续航向（0..360，可跨 ±360）
  const gpsHeadRef = useRef<number | null>(null); // 最近一次可信 GPS 航迹向
  const gpsHeadTsRef = useRef(0);
  const lastFixRef = useRef<{ lat: number; lon: number } | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const headSubRef = useRef<{ remove: () => void } | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTsRef = useRef(0);
  const routeRef = useRef<WalkRoute | null>(null); // 步行路网路线（null = 回退直线）
  const plantingRef = useRef(false); // 落盲盒异步请求进行中（防定位流重入）
  // ★ 2026-12-04 路网转向：把转向步骤挂到路线折线上，供「下一个该拐哪」实时判定
  const turnStepsRef = useRef<Array<{ step: RouteStep; routeIdx: number; s: number }>>([]);
  // ★ 沿路里程（米）：人在路线上走到哪了。折返段也能正确推进（见 projectOnRoute 注释）
  const routeSRef = useRef(0);
  const routeCumRef = useRef<number[]>([]);
  const routeLenRef = useRef(0);
  // 下一个转向点的坐标：箭头指它（它就在路线上，所以箭头永远沿着路走）
  const turnTargetRef = useRef<LatLon | null>(null);
  // ★ 2026-12-06 FB-01：箭头目标与文案必须同源——把 target 塞进同一个 state，一次 setState 同时更新，
  //   杜绝「箭头已经指向下一个转角、文字还停在上一句」的冲突。
  const [turnHint, setTurnHint] = useState<{
    title: string; glyph: string; distM: number; target: LatLon | null;
  } | null>(null);
  /** ★ FB-03：已消费的转向步骤（走过/航向判定已转），不会被 GPS 抖动倒退重新显示 */
  const passedTurnsRef = useRef<Set<string>>(new Set());
  /** ★ FB-04：偏航判定——连续 N 个定位点离路线过远才提示，避免单帧漂移误报 */
  const offRouteStreakRef = useRef(0);
  const [offRouteM, setOffRouteM] = useState<number | null>(null);
  const turnHintRef = useRef<typeof turnHint>(null);
  useEffect(() => { turnHintRef.current = turnHint; }, [turnHint]);
  const OFF_ROUTE_M = 45;
  const OFF_ROUTE_STREAK = 2;

  const stopAll = useCallback(() => {
    walkSessionStop(); // 到达/放弃/返回/卸载都停掉首页「正在运动中」
    if (watchIdRef.current != null) {
      Geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    headSubRef.current?.remove();
    headSubRef.current = null;
    accelSubRef.current?.remove();
    accelSubRef.current = null;
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  }, []);

  useEffect(() => () => stopAll(), [stopAll]);

  // ── 戒指指标采样（2026-12-04 结果页用）────────────────────────────────
  // 步行期间采戒指实时 HR 的样本点；同值去抖，避免一串相同读数把均值拉偏。
  useEffect(() => {
    if (phase !== 'walking' && phase !== 'waiting') return;
    if (typeof liveHr !== 'number' || !Number.isFinite(liveHr)) return;
    const arr = hrSamplesRef.current;
    const last = arr[arr.length - 1];
    if (last != null && Math.abs(last - liveHr) < 2) return;
    arr.push(liveHr);
    if (arr.length > 900) arr.shift();
  }, [liveHr, phase]);

  /** 步行开始：拍一次戒指当日累计值作基线（步数/热量的差值起点） */
  const snapshotRingBase = useCallback(() => {
    const snap = ringActivitySnapshot(ringRef.current, walkDayKey(Date.now()));
    ringBaseRef.current = { steps: snap.steps, kcal: snap.kcal };
    hrSamplesRef.current = [];
    setWalkAvgHr(null);
    setWalkSteps(null);
    setWalkKcal(null);
  }, []);

  // ★ 2026-12-06 FB-08：进行中实时指标（3 秒节流，避免每帧 setState）
  const [liveHrTxt, setLiveHrTxt] = useState('—');
  const [liveKcalTxt, setLiveKcalTxt] = useState('—');
  const lastLiveTickRef = useRef(0);
  useEffect(() => {
    if (phase !== 'walking') return;
    const now = Date.now();
    if (now - lastLiveTickRef.current < 3000) return;
    lastLiveTickRef.current = now;
    const hr = ring.metrics?.hr;
    setLiveHrTxt(typeof hr === 'number' && hr >= 30 && hr <= 210 ? String(Math.round(hr)) : '—');
    const snap = ringActivitySnapshot(ring, walkDayKey(now));
    const d = diffActivity(ringBaseRef.current, snap);
    setLiveKcalTxt(d.kcal != null ? String(d.kcal) : '—');
  }, [phase, ring]);

  /** 步行结束：结算心率均值 + 本次步数/热量增量；★ FB-09：同步写首页「刚走完的一程」 */
  const settleRingMetrics = useCallback((phaseTag: 'arrived' | 'quit') => {
    const hr = avgHrOf(hrSamplesRef.current);
    if (hr != null) setWalkAvgHr(hr);
    const snap = ringActivitySnapshot(ringRef.current, walkDayKey(Date.now()));
    const d = diffActivity(ringBaseRef.current, snap);
    if (d.steps != null) setWalkSteps(d.steps);
    if (d.kcal != null) setWalkKcal(d.kcal);
    void writeWalkLastResult({
      atMs: Date.now(),
      phase: phaseTag,
      distanceM: Math.round(walkedRef.current),
      elapsedSec: startTsRef.current ? Math.floor((Date.now() - startTsRef.current) / 1000) : 0,
      place: destPoiRef.current?.name ?? '',
      loop: loopActiveRef.current,
      hr: hr ?? null,
      kcal: d.kcal ?? null,
    }).catch(() => {});
  }, []);

  // ★ 2026-12-03 QA 深链 dev/walkmap：种一条假会话（当前定位周边合成起终点+轨迹）直接开地图页，
  //   真机自验终点地图渲染（WebGL 兜底/起终点标记/走过的路）不用真走 2 公里。
  // ★ 2026-12-04 QA 深链 dev/walkresult：同一条种子会话，直接进「一页式结果页」，
  //   并注入一组模拟戒指指标（心率/步数/热量）——验收数据卡排版与数值渲染。
  //   ★ 模拟值只在 QA 深链下注入，生产路径永远来自真机实走 + 戒指实测。
  useEffect(() => {
    const wantMap = walkboxQa.openMapWithSeed;
    const wantResult = walkboxQa.openResultWithSeed;
    const wantQuit = walkboxQa.openResultQuitWithSeed;
    if (!wantMap && !wantResult && !wantQuit) return;
    walkboxQa.openMapWithSeed = false;
    walkboxQa.openResultWithSeed = false;
    walkboxQa.openResultQuitWithSeed = false;
    const seed = (origin: { lat: number; lon: number }) => {
      const dest = destinationPoint(origin.lat, origin.lon, 48, 1800);
      const path: LatLon[] = [];
      for (let i = 0; i <= 12; i++) {
        const f = i / 12;
        path.push(destinationPoint(origin.lat, origin.lon, 48 + Math.sin(f * Math.PI * 1.5) * 22, 1800 * f));
      }
      startRef.current = origin;
      pathRef.current = path;
      destRef.current = dest;
      destPoiRef.current = { lat: dest.lat, lon: dest.lon, name: 'QA演示目的地' };
      resultPhaseRef.current = 'arrived';
      setTargetM(1800);
      setRemainM(0);
      setWalkedM(1280);
      setElapsed(1104);
      setRevealName('深圳中心公园');
      setRevealSub('深链种子会话 · 验证结果页数据卡');
      if (wantQuit) {
        // QA 专用：放弃路径 + **不注入任何戒指指标** → 验收「拿不到就显示 —，不显示假 0」
        resultPhaseRef.current = 'quit';
        setWalkedM(760);
        setElapsed(640);
        setRevealName('深圳中心公园');
        setRevealSub('QA 种子 · 放弃路径 + 无戒指数据');
        setPhase('quit');
      } else if (wantResult) {
        // QA 专用：模拟戒指侧指标，用于验收 8 个数据格的排版与数值渲染
        setWalkAvgHr(96);
        setWalkSteps(2184);
        setWalkKcal(112);
        setPhase('arrived');
      } else {
        setPhase('map');
      }
    };
    Geolocation.getCurrentPosition(
      (pos) => seed({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => seed({ lat: 22.547, lon: 114.055 }),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  }, []);

  /**
   * 目的地取名（★ 2026-12-03 降级链重做，用户实锤「首先选的那个位置还是坐标系」）：
   * ① 种盒时搜到的真实 POI 名 → ② BFF 逆地理（Nominatim + D1 缓存）
   * → ③ 方位描述「出发点东偏北 · 约2.1公里外」。
   * 旧链路 Nominatim reverse（境外源国内基本超时）→ 失败显示裸坐标，已整体移除。
   */
  const revealDestination = useCallback(async (p: { lat: number; lon: number }) => {
    setRevealName(null);
    const poi = destPoiRef.current;
    if (poi) {
      setRevealName(poi.name);
      if (poi.address) setRevealSub(poi.address);
      return;
    }
    const rev = await bffWalkReverse(p.lat, p.lon).catch(() => null);
    if (rev?.name) {
      setRevealName(rev.name);
      if (rev.address) setRevealSub(rev.address);
      return;
    }
    // 最后兜底：方位 + 距离描述（人话，不显示坐标数字）
    const origin = startRef.current ?? pathRef.current[0] ?? lastFixRef.current;
    if (origin) {
      const brg = bearingDeg(origin, p);
      const dist = haversine(origin, p);
      setRevealSub(`出发点${dirName(brg)}方向 ${fmtKm(dist)}处`);
    } else {
      setRevealSub('一处没来得及命名的小角落');
    }
  }, []);

  /** 距离 + 用时双条件都达标才写「今日走路完成」（走够 400m 且满 5 分钟） */
  const maybeMarkWalkDone = useCallback(() => {
    if (walkDoneMarkedRef.current) return;
    const sec = startTsRef.current ? Math.floor((Date.now() - startTsRef.current) / 1000) : 0;
    if (walkSessionQualifies(walkedRef.current, sec)) {
      walkDoneMarkedRef.current = true;
      void markWalkDone().catch(() => {});
    }
  }, []);

  /** 每个定位点：累计已走 + 更新剩余 + 到达判定（首点在 start 里先落盲盒） */
  const onFix = useCallback((p: { lat: number; lon: number }, acc: number) => {
    const dest = destRef.current;
    if (!dest) return;
    // 累计已走：只在定位质量可用、步进 >5 m（滤抖动）、单跳 <200 m（滤漂移）时累计
    const prev = lastFixRef.current;
    if (prev && acc > 0 && acc <= 50) {
      const step = haversine(prev, p);
      if (step > 5 && step < 200) {
        walkedRef.current += step;
        setWalkedM(walkedRef.current);
        // 距离 + 用时双条件校验（只走够距离但没满 5 分钟，不会标完成）
        maybeMarkWalkDone();
        // 同一批点既用于里程累计，也用于终屏地图的轨迹折线
        pathRef.current.push(p);
        // ★ GPS 航迹向：步长 ≥8m（够长才有可信方向）→ 记录「人实际在往哪走」，
        //   箭头 tick 优先用它（20 秒内有效），静止/漂移时回退罗盘。
        if (step >= 8) {
          gpsHeadRef.current = bearingDeg(prev, p);
          gpsHeadTsRef.current = Date.now();
        }
      }
    }
    lastFixRef.current = p;
    // ★ 2026-12-02 路网路线：剩余 = 沿路线到终点
    //   ★ 2026-12-04：改用「沿路里程」判定（折返段也不会卡死，见 projectOnRoute 注释）
    const route = routeRef.current;
    let remain: number;
    if (route) {
      // ★ 路网转向：下一个该做的动作 + 沿路剩余距离
      const turns = turnStepsRef.current;
      const gpsHead = gpsHeadRef.current != null && Date.now() - gpsHeadTsRef.current < 20000
        ? gpsHeadRef.current : null;
      const { remainM: r2, next, dTurn, offM, proj } = computeTurnHint(
        p, route, turns, routeSRef, routeLenRef.current, passedTurnsRef.current, gpsHead,
      );
      remain = r2;
      // ★ FB-04：偏航（连续 2 点离路线 >45m）→ 箭头改指回路线最近点，文案提示「回到路线」
      if (offM > OFF_ROUTE_M) {
        offRouteStreakRef.current += 1;
        if (offRouteStreakRef.current >= OFF_ROUTE_STREAK) {
          setOffRouteM(Math.round(offM));
          turnTargetRef.current = proj;
          setTurnHint({ title: '已偏离路线，回到路线', glyph: '↩', distM: Math.round(offM), target: proj });
        }
      } else {
        offRouteStreakRef.current = 0;
        setOffRouteM((prev) => (prev === null ? prev : null));
        if (next) {
          const target = { lat: next.step.lat, lon: next.step.lon };
          const title = turnTitle(next.step);
          setTurnHint((prev) =>
            prev && prev.title === title && Math.abs(prev.distM - dTurn) < 8 && prev.target?.lat === target.lat
              ? prev
              : { title, glyph: MODIFIER_GLYPH[next.step.modifier] || '↑', distM: dTurn, target },
          );
        } else {
          // 没有更多转向 → 箭头指终点
          setTurnHint((prev) => (prev === null ? prev : {
            title: '沿路直走到目的地', glyph: '↑', distM: Math.round(r2), target: dest,
          }));
        }
      }
    } else {
      remain = haversine(p, dest);
      setOffRouteM(null);
      setTurnHint((prev) => (prev === null ? prev : null));
    }
    setRemainM(remain);
    if (remain <= ARRIVE_M) {
      stopAll();
      resultPhaseRef.current = 'arrived';
      settleRingMetrics('arrived'); // 结算这一程的心率均值 + 本次步数/热量
      setPhase('arrived');
      void revealDestination(dest);
    }
  }, [revealDestination, stopAll, maybeMarkWalkDone, settleRingMetrics]);

  // 地图 key 从 Worker secret 远程读取，源码不存明文；失败自动回退 SVG 路线图。
  const [mapKey, setMapKey] = useState('');
  useEffect(() => {
    let alive = true;
    void getMapKey().then((k) => { if (alive) setMapKey(k); });
    return () => { alive = false; };
  }, []);
  const hasMapKey = isRemoteMapKey(mapKey);

  const start = useCallback(async () => {
    setLocErr(null);
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') {
      setDeniedOnce(true);
      setPhase('denied');
      return;
    }
    // 重置状态后先进「等待定位」态：首点到了才落盲盒（阻塞式 getCurrentPositionAsync 在室内冷启动会挂死）
    destRef.current = null;
    lastFixRef.current = null;
    startRef.current = null;
    pathRef.current = [];
    routeRef.current = null;
    turnStepsRef.current = [];
    routeSRef.current = 0;
    routeCumRef.current = [];
    routeLenRef.current = 0;
    turnTargetRef.current = null;
    passedTurnsRef.current = new Set();
    offRouteStreakRef.current = 0;
    setOffRouteM(null);
    setTurnHint(null);
    destPoiRef.current = null;
    plantingRef.current = false;
    headSmoothRef.current = null;
    gpsHeadRef.current = null;
    gpsHeadTsRef.current = 0;
    walkedRef.current = 0;
    walkDoneMarkedRef.current = false;
    setRemainM(0);
    setWalkedM(0);
    setElapsed(0);
    setRevealName(null);
    setRevealSub(null);
    setStaticMapUrl(null); // 新的一程 → 旧的底图作废，重新向 BFF 要
    setTileFailed(false);  // 新的一程 → 重置瓦片失败标记
    snapshotRingBase(); // 新的一程 → 重新拍戒指当日累计值基线（步数/热量差值起点）
    setPhase('waiting');

    // 定位流（系统 LocationManager，不依赖 GMS）：第一个 fix 落盲盒 → walking；后续 fix 走 onFix
    console.log('[WalkBox] starting geolocation watch');
    watchIdRef.current = Geolocation.watchPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        if (!destRef.current && !plantingRef.current) {
          // ★ 路网导航：落盲盒前先要一条真实人行路线（Worker → Valhalla pedestrian，免 key）
          //   （随机方向重试 4 次，路线长度合理才收）；失败回退直线落点（旧行为）。
          //   箭头指向路线下一航点、剩余距离沿路线累计——不再隔着马路/栏杆指直线。
          plantingRef.current = true;
          // ★ 2026-12-06（用户实锤）：选 1km 就该是 1km 左右，不能落出 1.5~2km。
          //   旧口径把「直线候选距离」当档位，再叠 POI 距离带(0.45~2.2×) + 路线绕行(1.3~1.5×)，
          //   两处放大叠加 → 1km 档显示成 1.5~2km。
          //   新口径：**用户档位 = 真实步行路线的目标总长**，直线落点按绕行系数反推。
          const wantLoop = loopMode;
          const goalM = (walkboxQa.qaKm > 0 ? walkboxQa.qaKm : pickKm) * 1000; // 用户选的档位 = 想走的路线总长（QA 深链可指定）
          const legM = wantLoop ? goalM / 2 : goalM;   // 单程路线目标（环线时去程=半程）
          const DETOUR = 1.35;                         // 步行绕行预估系数（Valhalla pedestrian 实测 1.3~1.5）
          const straightLegM = legM / DETOUR;          // 生成候选落点用的**直线**距离
          const TOL = 0.15;                            // 路线长度容差 ±15%（离散 POI + 路网，做不到精确到几米）
          loopActiveRef.current = wantLoop;
          startRef.current = p;
          pathRef.current = [p];
          lastFixRef.current = p;
          startTsRef.current = Date.now();
          void (async () => {
            let route: WalkRoute | null = null;
            let poi: WalkPoi | null = null;
            let lastPoi: WalkPoi | null = null; // 搜到但路线没过的最近一个 POI（直线兜底用）
            // ★ 2026-12-03：POI/路线改走自有 BFF，key 只在 Worker secret。
            //   hasMapKey 只管地图 WebView 那块，不再门槛这里（后端有 key）。
            // ★ 2026-12-06 距离修正（用户实锤）：
            //   不再「第一个满足宽泛距离带的候选就用」，改为**多轮取路线总长最接近档位的一个**。
            //   候选直线落点 = 单程目标 / 绕行系数（1.35），这样真实路网走出来才 ≈ 档位。
            //   命中 ±15% 立即收；6 轮都没命中则取误差最小的（>35% 就放弃、走直线兜底，
            //   宁可没地名也不给用户一个明显偏离档位的目的地）。免费源零配额，多试不花钱。
            let best: { route: WalkRoute; poi: WalkPoi | null; err: number } | null = null;
            for (let i = 0; i < 6 && !route; i++) {
              const dir = Math.random() * 360;
              const cand = destinationPoint(p.lat, p.lon, dir, straightLegM);
              // 候选落点周边搜店/公园（走 BFF），搜到再按它要步行路线
              const poiCand = await fetchNearbyPoi(p, cand, straightLegM);
              if (poiCand) lastPoi = poiCand;
              const aim = poiCand ?? cand;
              const r = await fetchWalkingRoute(p, aim);
              if (!r || r.pts.length < 2) continue;

              let totalM = r.distM;
              let combined: WalkRoute = r;
              if (wantLoop) {
                // 回程：目的地 → 出发点（另算一条真实步行路线），两段拼起来成环
                const back = await fetchWalkingRoute(aim, p);
                if (!back || back.pts.length < 2) continue; // 回程算不出来就换方向重试，不硬凑
                totalM = r.distM + back.distM;
                combined = {
                  pts: [...r.pts, ...back.pts.slice(1)],
                  distM: totalM,
                  steps: [...(r.steps || []), ...(back.steps || [])],
                };
              }
              const err = Math.abs(totalM - goalM) / goalM;
              if (!best || err < best.err) best = { route: combined, poi: poiCand, err };
              if (err <= TOL) { route = combined; poi = poiCand; break; }
            }
            // 没命中容差带 → 用误差最小的一程（但偏离超过 35% 就别硬塞给用户）
            if (!route && best && best.err <= 0.35) {
              route = best.route;
              poi = best.poi;
            }
            if (route) {
              routeRef.current = route;
              // ★ 2026-12-04：沿路里程表 + 转向步骤挂载（箭头/转向提示都靠它）
              const cum = cumulativeDistances(route.pts);
              routeCumRef.current = cum;
              routeLenRef.current = cum[cum.length - 1] || route.distM;
              turnStepsRef.current = mapTurnStepsToRoute(route.steps || [], route.pts, cum);
              routeSRef.current = 0;
              turnTargetRef.current = null;
              passedTurnsRef.current = new Set();
              offRouteStreakRef.current = 0;
              setOffRouteM(null);
              setTurnHint(null);
              destRef.current = route.pts[route.pts.length - 1];
              setTargetM(route.distM);
              setRemainM(route.distM);
              // ★ 2026-12-04：落盒瞬间人往往站着不动 → onFix 不会立刻触发
              //   → 转向提示卡会一直空着。这里立刻算一次，让用户马上看到
              //   「先往哪走 / 第一个拐弯还有多远」。
              {
                const t0 = computeTurnHint(
                  p, route, turnStepsRef.current, routeSRef, routeLenRef.current,
                  passedTurnsRef.current, null,
                );
                const nx = t0.next;
                if (nx) {
                  const target = { lat: nx.step.lat, lon: nx.step.lon };
                  turnTargetRef.current = target;
                  setTurnHint({
                    title: turnTitle(nx.step),
                    glyph: MODIFIER_GLYPH[nx.step.modifier] || '↑',
                    distM: t0.dTurn,
                    target,
                  });
                }
              }
            } else if (lastPoi) {
              // 有真实 POI 但路线规划没过 → 直线引导到 POI 门口（仍是真实地名）
              poi = lastPoi;
              routeRef.current = null;
              destRef.current = { lat: poi.lat, lon: poi.lon };
              setTargetM(Math.round(haversine(p, destRef.current)));
              setRemainM(Math.round(haversine(p, destRef.current)));
              console.log(`[WalkBox] route unavailable → straight to POI "${poi.name}"`);
            } else {
              routeRef.current = null;
              const dir = Math.random() * 360;
              // ★ 2026-12-06：兜底直线落点也按「直线距离 ≈ 档位/绕行系数」放，
              //   否则兜底路径又变回「选 1km 落 1km 直线 = 走出来 1.35km」的老毛病。
              destRef.current = destinationPoint(p.lat, p.lon, dir, straightLegM);
              setTargetM(goalM);
              setRemainM(goalM);
              console.log(`[WalkBox] walking route unavailable → straight-line fallback dir=${dir.toFixed(0)}° goal=${goalM}m`);
            }
            destPoiRef.current = poi;
                    plantingRef.current = false;
            setPhase('walking');
            walkSessionStart(); // 首页「正在运动中」联动
            // 计时从落盲盒那一刻起（等待定位期间不计入）
            if (!timerRef.current) {
              timerRef.current = setInterval(() => {
                walkSessionHeartbeat();
                setElapsed(Math.floor((Date.now() - startTsRef.current) / 1000));
                // 走够距离后原地等满 5 分钟也需触发完成校验
                maybeMarkWalkDone();
              }, 1000);
            }
            console.log(`[WalkBox] planted ${route ? `route ${Math.round(route.distM)}m ${route.pts.length}pts` : `${goalM}m goal straight`} @ ${p.lat.toFixed(4)},${p.lon.toFixed(4)} acc=${pos.coords.accuracy}${poi ? ` poi="${poi.name}"` : ''} (err=${best ? (best.err * 100).toFixed(0) : '-'}%)`);
          })();
        }
        onFix(p, pos.coords.accuracy ?? 0);
      },
      (err) => {
        console.log(`[WalkBox] geolocation err code=${err.code} msg=${err.message}`);
        setLocErr(`定位出问题了（${err.message}），回户外开阔处再试。`);
      },
      { enableHighAccuracy: true, distanceFilter: 8, timeout: 20000, maximumAge: 30000 },
    );
    // 罗盘流（★ 2026-12-03 倾斜补偿版）：加速度计定重力 + 磁力计定北向，
    // 手机平持/前倾/侧倾都能指对；解卷绕+低通防 ±180° 跳变和抖动。
    Accelerometer.setUpdateInterval(100);
    accelSubRef.current = Accelerometer.addListener((v) => { accelRef.current = v; });
    Magnetometer.setUpdateInterval(100);
    headSubRef.current = Magnetometer.addListener(({ x, y, z }) => {
      if (!accelRef.current) return;
      const raw = headingFromTilt(accelRef.current, { x, y, z });
      if (raw == null) return; // 数据不可信（剧烈晃动/近乎竖直）→ 保持上一航向
      headSmoothRef.current = headSmoothRef.current == null
        ? raw
        : smoothHeading(headSmoothRef.current, raw);
      headingRef.current = headSmoothRef.current;
    });
  }, [onFix, pickKm, maybeMarkWalkDone]);

  /**
   * ★ 2026-12-04 QA 深链 dev/walklive：走**真实**落盒流程。
   *
   * 与 walkmap / walkresult 的区别 —— 那两个注入的是假会话 + 假指标；
   * walklive 不注入任何假数据，而是调用真实的 `start()`：
   *   · 真实手机 GPS 定位（系统 LocationManager）
   *   · 真实免费 POI 搜索（Worker → Overpass / Nominatim）
   *   · 真实免费步行路线（Worker → Valhalla pedestrian）
   *   · 真实转向步骤（用于验证「以走路路线为准的转向箭头」）
   *
   * 目的：验收「全免费链路」在真机上确实跑通，且不消耗任何付费配额。
   * 权限已被授予时立即开始；未授予则停在 denied 态（由用户手动授权后重开深链）。
   */
  useEffect(() => {
    if (!walkboxQa.openLive) return;
    walkboxQa.openLive = false;
    if (walkboxQa.qaKm > 0) setPickKm(walkboxQa.qaKm); // QA 指定档位 → UI 同步显示
    console.log(`[WalkBox-QA] walklive: 开始真实落盒链路 km=${walkboxQa.qaKm || pickKm}`);
    void start();
  }, [start]);

  // 箭头角 = 目的地方位角 - 当前朝向（GPS 航迹向优先，罗盘兜底；弹簧过渡提速）
  useEffect(() => {
    if (phase !== 'walking') return;
    let raf: number;
    const tick = () => {
      const dest = destRef.current;
      const cur = lastFixRef.current;
      // ★ 走起来（GPS 航迹向 20 秒内新鲜）以人实际移动方向为准；静止/刚起步用罗盘
      const gpsFresh = gpsHeadRef.current != null && Date.now() - gpsHeadTsRef.current < 20000;
      const head = gpsFresh ? gpsHeadRef.current : headSmoothRef.current;
      if (dest && cur && head != null) {
        // ★ 路网导航：优先指「下一个转向点」——转向点坐标就在路线折线上，
        //   所以箭头永远沿着人行道走（不再隔着马路/栏杆指直线）。
        //   没有转向点了就指「沿路再走 30m 的那个路线点」（同样在路上，不会指偏）；
        //   完全没路线才回退直线方位。
        const route = routeRef.current;
        // ★ FB-01：箭头目标与下方文案读**同一份** turnHint.target（含偏航时的「回到路线」点），
        //   不再各读各的 ref —— 从根上消除「箭头与文字冲突」。
        const turnT = turnHintRef.current?.target ?? null;
        let target: LatLon | null = turnT;
        if (!target && route && route.pts.length) {
          const cum = routeCumRef.current;
          const want = routeSRef.current + 30;
          let bi = route.pts.length - 1;
          for (let i = 0; i < cum.length; i++) {
            if (cum[i] >= want) { bi = i; break; }
          }
          target = route.pts[bi];
        }
        if (!target) target = dest;
        const rel = (bearingDeg(cur, target) - head + 540) % 360 - 180;
        Animated.spring(rot, { toValue: rel, friction: 12, tension: 140, useNativeDriver: true }).start();
      }
      raf = requestAnimationFrame(tick) as unknown as number;
    };
    raf = requestAnimationFrame(tick) as unknown as number;
    return () => cancelAnimationFrame(raf);
  }, [phase, rot]);

  // ★ 2026-12-06 FB-05：手动刷新路线（走错路/被施工挡住时用户自己触发重算）
  const [refreshing, setRefreshing] = useState(false);
  const lastRefreshTsRef = useRef(0);
  const refreshRoute = useCallback(async () => {
    const cur = lastFixRef.current;
    const dest = destRef.current;
    if (!cur || !dest || refreshing) return;
    setRefreshing(true);
    try {
      const r = await fetchWalkingRoute(cur, dest);
      if (r && r.pts.length >= 2) {
        const cum = cumulativeDistances(r.pts);
        routeRef.current = r;
        routeCumRef.current = cum;
        routeLenRef.current = cum[cum.length - 1] || r.distM;
        routeSRef.current = 0;
        turnStepsRef.current = mapTurnStepsToRoute(r.steps || [], r.pts, cum);
        passedTurnsRef.current = new Set();
        offRouteStreakRef.current = 0;
        setOffRouteM(null);
        setRemainM(routeLenRef.current);
        // 立刻重算「先往哪走」（站着不动也要有提示）
        const h = computeTurnHint(
          cur, r, turnStepsRef.current, routeSRef, routeLenRef.current,
          passedTurnsRef.current, null,
        );
        if (h.next) {
          const target = { lat: h.next.step.lat, lon: h.next.step.lon };
          turnHintRef.current = {
            title: turnTitle(h.next.step),
            glyph: MODIFIER_GLYPH[h.next.step.modifier] || '↑',
            distM: h.dTurn,
            target,
          };
          setTurnHint(turnHintRef.current);
        } else {
          setTurnHint(null);
        }
        setLocErr(null);
      } else {
        setLocErr('这段暂时算不出新路线，继续按原方向走，或稍后再试。');
      }
    } finally {
      lastRefreshTsRef.current = Date.now();
      setRefreshing(false);
    }
  }, [refreshing]);

  /** 「今天就到这里」：停流 + 揭晓（没走到也揭晓，过程同样值得留念） */
  const giveUp = useCallback(() => {
    stopAll();
    resultPhaseRef.current = 'quit';
    settleRingMetrics('quit'); // 放弃也要结算已走这一段的数据
    setPhase('quit');
    const dest = destRef.current;
    if (dest) void revealDestination(dest);
  }, [revealDestination, stopAll, settleRingMetrics]);

  const backToSetup = useCallback(() => {
    stopAll();
    destRef.current = null;
    lastFixRef.current = null;
    setPhase('setup');
  }, [stopAll]);

  /** 「完成」：结束这一程，回到 App 首页（Tab 的 Today）。 */
  const finishWalk = useCallback(() => {
    stopAll();
    try {
      navigation.navigate('Main' as never, { screen: 'Today' } as never);
    } catch {
      navigation.goBack();
    }
  }, [stopAll, navigation]);

  const openAppSettings = useCallback(() => {
    void Location.requestForegroundPermissionsAsync().then((r) => {
      if (r.status === 'granted') setPhase('setup');
      else setDeniedOnce(true);
    });
  }, []);

  const arrowSize = useMemo(() => theme.sp(46), []);

  // ── 终点地图可见区几何 ────────────────────────────────────────────────
  // WebView 是全屏铺底的，但上方有返回条、下方有信息卡，真实可见的地图区是中间那一段。
  // 静态图按这个区域的宽高比出图，<img> 用 object-fit:cover 铺满 → 零裁切、零拉伸。
  const win = useWindowDimensions();
  const mapRegionH = Math.max(240, win.height - MAP_TOP_PX - MAP_CARD_PX);
  const mapAspect = win.width / mapRegionH;

  // ★ 2026-12-04 结果页改「一页式：地图 + 数据卡」（对齐竞品的户外步行结果页）：
  //   上半屏 = 真实地图（起终标记 + 实际轨迹），下半屏 = 目的地揭晓 + 8 项运动数据。
  const resultMapH = Math.round(win.height * 0.40);
  const isResultPhase = phase === 'arrived' || phase === 'quit';

  // 结果页 8 项指标：距离/用时（GPS）+ 配速/速度（算）+ 心率/步数/热量（戒指）+ 状态
  const walkMetrics = useMemo(() => deriveWalkMetrics({
    distanceM: walkedM,
    elapsedSec: elapsed,
    avgHr: walkAvgHr,
    steps: walkSteps,
    kcal: walkKcal,
    targetM,
    phase: phase === 'quit' ? 'quit' : 'arrived',
  }), [walkedM, elapsed, walkAvgHr, walkSteps, walkKcal, targetM, phase]);
  const stageTopPct = (MAP_TOP_PX / win.height) * 100;
  const stageHeightPct = (mapRegionH / win.height) * 100;

  // 向 BFF 要一张静态底图（后端取图 + D1 缓存）—— **仅作兜底**。
  // ★ 2026-12-04 竞品同构架构：底图主路径是瓦片（零 key、零 LBS 配额、不会锁）。
  //   静态图每张都要耗一次地图厂商配额，所以只在「瓦片确实拿不到」时才去取，
  //   否则每次开地图都白烧一次配额。瓦片层通过 WebView postMessage 回报成败。
  useEffect(() => {
    if (phase !== 'map' && phase !== 'arrived' && phase !== 'quit') return;
    if (!tileFailed) return; // 瓦片正常 → 不取静态图，省配额
    let cancelled = false;
    const run = async () => {
      const start = startRef.current ?? lastFixRef.current;
      const dest = destRef.current ?? start;
      if (!start || !dest) return;
      const path = pathRef.current.length > 0 ? pathRef.current : [start, dest];
      const url = await bffWalkStaticMap(start, dest, path, mapAspect).catch(() => null);
      if (cancelled) return;
      if (url) setStaticMapUrl(url);
    };
    void run();
    return () => { cancelled = true; };
  }, [phase, mapAspect, tileFailed]);

  const mapSource = useMemo(() => {
    const start = startRef.current ?? lastFixRef.current ?? { lat: 0, lon: 0 };
    const dest = destRef.current ?? start;
    const path = pathRef.current.length > 0 ? pathRef.current : [start, dest];
    return buildWalkBoxMapSource({
      start,
      dest,
      path,
      revealName: revealName ?? revealSub ?? '目的地',
      mapKey,
      staticMapUrl,
      // ★ 2026-12-04 竞品同构架构：底图走瓦片代理（零 key、零 LBS 配额、不会锁），
      //   轨迹用手机 GPS 自己采的路径。瓦片不可用时页面内自动降级到 SVG 示意图。
      tileBase: WALK_TILE_BASE,
      // 结果页地图铺满整块区域；独立地图页要给底部信息卡留出空间
      stageTopPct: isResultPhase ? 0 : stageTopPct,
      stageHeightPct: isResultPhase ? 100 : stageHeightPct,
      stageWidth: win.width,
      stageHeight: isResultPhase ? resultMapH : mapRegionH,
    });
  }, [phase, revealName, revealSub, mapKey, staticMapUrl, stageTopPct, stageHeightPct, win.width, mapRegionH, isResultPhase, resultMapH]);

  const openMap = useCallback(() => setPhase('map'), []);
  const closeMap = useCallback(() => setPhase(resultPhaseRef.current), []);

  /**
   * 地图 WebView 的消息回调（2026-12-04）：
   *   tileReady → 瓦片底图可用（主路径成功，零配额）
   *   tileFail  → 瓦片全挂 → 触发后端静态图兜底（会耗一次地图厂商配额）
   * 瓦片正常时不再预取静态图 → 每次开地图不再白烧一次配额。
   */
  const handleMapMessage = useCallback((e: any) => {
    try {
      const data = JSON.parse(e?.nativeEvent?.data || '{}');
      if (data?.type === 'tileFail') setTileFailed(true);
    } catch { /* 忽略非 JSON 消息 */ }
  }, []);

  return (
    <View style={styles.page}>
      {/* ★ 2026-12-09：setup 有 CalmHero，根渐变须在图头区间保持 bgTop（配套 calmPageGradient），
          否则图头底部纯 bgTop 与已变深的页面背景之间出现硬切线 */}
      <LinearGradient
        {...(phase === 'setup' ? calmPageGradient() : {
          colors: [...theme.colors.bgGradStops] as unknown as string[],
          locations: [...theme.colors.bgGradLocs] as unknown as number[],
        })}
        style={StyleSheet.absoluteFill}
      />
      <StatusBar barStyle="light-content" />
      {phase === 'setup' && (
        <View style={{ flex: 1 }}>
          {/* ★ 2026-12-09 五页统一：setup 页加大图头（与睡眠/情绪同一套 CalmHero），补上返回 */}
          <CalmHero
            source={require('../assets/tool_walkbox.jpg')}
            kicker="WALK · SURPRISE"
            title="运动盲盒"
            sub="跟着箭头走，到了才知道去哪"
            onBack={() => navigation.goBack()}
          />
          <View style={styles.center}>
          <Text style={styles.lead}>选一个距离出发。{'\n'}屏幕上只有一个箭头，走到目的地 {ARRIVE_M} 米内，才揭晓这是哪。</Text>
          <View style={styles.chipRow}>
            {DIST_OPTS.map((k) => (
              <TouchableOpacity key={k} onPress={() => setPickKm(k)} style={[styles.chip, pickKm === k && styles.chipOn]}>
                <Text style={[styles.chipTxt, pickKm === k && styles.chipTxtOn]}>{k} km</Text>
              </TouchableOpacity>
            ))}
          </View>
          {/* ★ FB-07：往返环线开关 —— 选 2km 则 1km 到目的地、1km 走回出发点 */}
          <TouchableOpacity
            onPress={() => setLoopMode((v) => !v)}
            style={[styles.loopChip, loopMode && styles.loopChipOn]}
          >
            <Text style={[styles.loopChipTxt, loopMode && styles.loopChipTxtOn]}>
              {loopMode ? '↺ 往返环线 · 走回出发点' : '↺ 往返环线（可选）'}
            </Text>
          </TouchableOpacity>
          {locErr ? <Text style={styles.err}>{locErr}</Text> : null}
          <GlassCTA
            style={styles.primary}
            contentStyle={styles.primaryInner}
            onPress={start}
            accessibilityLabel="开始散步"
          >
            <Text style={glassText.primary}>开始散步</Text>
          </GlassCTA>
          {deniedOnce ? (
            <TouchableOpacity onPress={openAppSettings}>
              <Text style={styles.link}>定位权限没打开 · 再试一次</Text>
            </TouchableOpacity>
          ) : null}
          <Text style={styles.note}>散步需要定位权限，仅在你走路时使用，不会在后台跟踪你。</Text>
          </View>
        </View>
      )}

      {(phase === 'waiting' || phase === 'walking') && (
        <View style={styles.center}>
          <Text style={styles.leadSmall}>{phase === 'waiting' ? '正在等第一个定位点…' : '跟着箭头走'}</Text>
          <Animated.View style={{ transform: [{ rotate: rotDeg }], marginVertical: theme.sp(8), opacity: phase === 'waiting' ? 0.4 : 1 }}>
            <Svg width={arrowSize} height={arrowSize} viewBox="0 0 24 24" fill={theme.colors.textWhite}>
              <Path d="M12 2 L18 20 L12 16 L6 20 Z" />
            </Svg>
          </Animated.View>
          {phase === 'walking' ? (
            <>
              {/* ★ 2026-12-04 路网转向提示：箭头指着下一个转向点，这里说清「拐哪 + 还有多远」 */}
              {turnHint ? (
                <View style={[styles.turnBanner, offRouteM != null && styles.turnBannerWarn]}>
                  <Text style={styles.turnGlyph}>{turnHint.glyph}</Text>
                  <Text style={styles.turnTitle} numberOfLines={1}>{turnHint.title}</Text>
                  <Text style={styles.turnDist}>
                    {turnHint.distM >= 1000
                      ? `${(turnHint.distM / 1000).toFixed(1)} km`
                      : `${Math.round(turnHint.distM)} 米`}
                  </Text>
                </View>
              ) : null}
              <Text style={styles.bigNum}>{fmtBig(remainM)}</Text>
              <Text style={styles.leadSmall}>{fmtUnit(remainM)}</Text>
              <View style={styles.statRow}>
                <View style={styles.stat}><Text style={styles.statNum}>{fmtBig(walkedM)}</Text><Text style={styles.statLabel}>已走 {walkedM >= 1000 ? 'km' : 'm'}</Text></View>
                <View style={styles.stat}><Text style={styles.statNum}>{fmtClock(elapsed)}</Text><Text style={styles.statLabel}>用时</Text></View>
                <View style={styles.stat}><Text style={styles.statNum}>{(targetM / 1000).toFixed(1)}</Text><Text style={styles.statLabel}>盲盒距离 km</Text></View>
              </View>
              {/* ★ 2026-12-06 FB-08：进行中实时显示戒指心率 + 本次消耗热量（节流 3s 更新） */}
              <View style={styles.liveMetricRow}>
                <Text style={styles.liveMetric}>心率 {liveHrTxt}</Text>
                <Text style={styles.liveMetricSep}>·</Text>
                <Text style={styles.liveMetric}>消耗 {liveKcalTxt}</Text>
              </View>
              {/* ★ 2026-12-06 FB-05：手动刷新/重算路线，走错路时自己触发重规划 */}
              <TouchableOpacity
                style={styles.refreshBtn}
                disabled={refreshing || Date.now() - lastRefreshTsRef.current < 5000}
                onPress={refreshRoute}
              >
                <Text style={styles.refreshTxt}>{refreshing ? '正在重算…' : '走错了？刷新路线'}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <Text style={styles.note}>到窗边或户外会更快；拿到位置后盲盒立刻开出。</Text>
          )}
          <TouchableOpacity style={styles.ghost} onPress={giveUp}>
            <Text style={styles.ghostTxt}>{phase === 'waiting' ? '不走了' : '今天就到这里'}</Text>
          </TouchableOpacity>
          {phase === 'walking' ? <Text style={styles.note}>保持亮屏；熄屏后定位会暂停。</Text> : null}
        </View>
      )}

      {(phase === 'arrived' || phase === 'quit') && (
        /* ★ 2026-12-04 一页式结果页：上半屏真实地图 + 下半屏「目的地 + 8 项运动数据」卡。
           竞品（COLMI 公版 App）的户外步行结果页只有运动数据、没有目的地；
           我们反过来——目的地揭晓是主角，运动数据是佐证。

           ★ 2026-12-04 真机实锤修正：地图必须**独立于 ScrollView**（自己占上半屏），
             数据卡单独一个 ScrollView。
             原因：地图放在 ScrollView 里时，ScrollView 会抢走垂直滑动手势 →
             地图拖不动（真机实锤：swipe 后地图纹丝不动）。
             拆开之后：地图区滑动 = 平移地图，数据卡区滑动 = 滚页面，互不干扰。 */
        <View style={styles.resultRoot}>
          <View style={[styles.resultMapWrap, { height: resultMapH }]}>
            <WebView
              source={mapSource}
              style={StyleSheet.absoluteFill}
              javaScriptEnabled
              domStorageEnabled
              originWhitelist={['*']}
              scrollEnabled={false}
              bounces={false}
              onMessage={handleMapMessage}
            />
          </View>

          <ScrollView
            style={styles.resultDataScroll}
            contentContainerStyle={styles.resultScroll}
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <View style={styles.resultCard}>
            <View style={styles.resultDestRow}>
              <View style={styles.resultDestCol}>
                <Text style={styles.revealLabel}>{phase === 'quit' ? '没走到也揭晓 · 目的地是' : '目的地是'}</Text>
                <Text style={styles.resultDest} numberOfLines={2}>{revealName ?? revealSub ?? '正在查…'}</Text>
              </View>
              <View style={styles.resultTag}>
                <Text style={styles.resultTagTxt}>户外步行</Text>
              </View>
            </View>

            <View style={styles.heroRow}>
              <View style={styles.heroCell}>
                <Text style={styles.heroNum}>{walkMetrics.distanceTxt}</Text>
                <Text style={styles.heroUnit}>{walkMetrics.distanceUnit}</Text>
              </View>
              <View style={styles.heroCell}>
                <Text style={styles.heroNum}>{walkMetrics.elapsedTxt}</Text>
                <Text style={styles.heroUnit}>用时</Text>
              </View>
            </View>

            <View style={styles.grid}>
              <MetricCell label="平均配速" value={walkMetrics.paceTxt} unit="/km" />
              <MetricCell label="平均速度" value={walkMetrics.speedTxt} unit="km/h" />
              <MetricCell label="平均心率" value={walkMetrics.hrTxt} unit="bpm" />
              <MetricCell label="累计步数" value={walkMetrics.stepsTxt} unit="步" />
              <MetricCell label="消耗热量" value={walkMetrics.kcalTxt} unit="kcal" />
              <MetricCell label="状态" value={walkMetrics.statusTxt} />
            </View>

            <Text style={styles.note}>{phase === 'arrived' ? '走到才算数，这次是完整的一程。' : '没走到也值得记录——路上看到的比终点更多。'}</Text>

            {/* ★ 2026-12-06 目的地打卡：拍照 + 一句话笔记，日历可回看。只记录「你来过这里」，不评分。 */}
            <View style={styles.checkInBlock}>
              {todayCheckIns.length > 0 ? (
                <View style={styles.checkedBanner}>
                  <Text style={styles.checkedIcon}>✓</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.checkedTitle}>已经来这儿打卡</Text>
                    <Text style={styles.checkedSub} numberOfLines={1}>{todayCheckIns[0].place || '这一站'}</Text>
                  </View>
                  <TouchableOpacity onPress={() => setCheckInSheetOpen(true)}>
                    <Text style={styles.checkedMore}>再打一个</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity style={styles.checkInBtn} onPress={() => setCheckInSheetOpen(true)} activeOpacity={0.85}>
                  <Text style={styles.checkInIcon}>◎</Text>
                  <Text style={styles.checkInTxt}>在这里打卡 · 拍张照写句话</Text>
                  <Text style={styles.checkInArrow}>›</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => navigation.navigate('WalkCheckInCalendar' as never)}>
                <Text style={styles.calendarLink}>看我的打卡日历 ›</Text>
              </TouchableOpacity>
            </View>

            {/* ★ 2026-12-04（用户：「那两个按钮怎么这么奇怪呢？大小呀，然后就两个嘛，左边换个距离，右边完成，左右两个就好了」）：
                改为左右并排、等宽等高的一对按钮。原设计是「白底大圆钮 + 下划线文字链」，
                一个 360 宽一个只有几个字，视觉重量严重失衡。 */}
            <View style={styles.resultActions}>
              <TouchableOpacity
                style={styles.actionGhost}
                onPress={backToSetup}
                activeOpacity={0.75}
              >
                <Text style={styles.actionGhostTxt}>换个距离</Text>
              </TouchableOpacity>
              <GlassCTA
                style={styles.actionSolid}
                contentStyle={styles.fullInner}
                onPress={finishWalk}
                accessibilityLabel="完成"
              >
                <Text style={glassText.primary}>完成</Text>
              </GlassCTA>
            </View>
            </View>
          </ScrollView>
        </View>
      )}

      {/* 结果页顶栏：固定浮层（不随内容滚动）——绝对定位放在 ScrollView 之外，
          否则会跟着内容上滚被状态栏压住（「放大」按钮会点不到） */}
      {(phase === 'arrived' || phase === 'quit') && (
        <View style={styles.resultTop} pointerEvents="box-none">
          <View style={styles.mapTop}>
            <TouchableOpacity style={styles.mapBack} onPress={backToSetup}>
              <Text style={styles.mapBackTxt}>‹</Text>
            </TouchableOpacity>
            <Text style={styles.mapTitle}>
              {phase === 'arrived' ? (loopActiveRef.current ? '走回来了' : '走到了') : '今天就到这里'}
            </Text>
            <View style={{ flex: 1 }} />
            <TouchableOpacity style={styles.mapZoom} onPress={openMap}>
              <Text style={styles.mapZoomTxt}>放大</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {phase === 'map' && (
        <View style={StyleSheet.absoluteFill}>
          <WebView
            source={mapSource}
            style={StyleSheet.absoluteFill}
            javaScriptEnabled
            domStorageEnabled
            originWhitelist={['*']}
            onMessage={handleMapMessage}
          />
          <View style={styles.mapTop}>
            <TouchableOpacity style={styles.mapBack} onPress={closeMap}>
              <Text style={styles.mapBackTxt}>‹</Text>
            </TouchableOpacity>
            <Text style={styles.mapTitle}>这一程</Text>
          </View>
          <View style={styles.mapCard}>
            <Text style={styles.mapHead}>{resultPhaseRef.current === 'arrived' ? '走到了' : '今天就到这里'} · {revealName ?? revealSub ?? '目的地'}</Text>
            <Text style={styles.mapSub}>出发 → 目的地，下面是你实际走过的路。</Text>
            {/* ★ 2026-12-04：底图改瓦片后，这行只在「瓦片也拿不到」时才出现。
                原来按静态图 staticMapUrl 判断 → 瓦片已出图却仍显示「主底图暂不可用」（真机实锤）。
                ★ v226 修复（验收发现）：免 key 化后 hasMapKey 恒 false，旧条件 !hasMapKey && !staticMapUrl
                  恒成立 → 瓦片正常出图也永远挂这行残留文案。改成只认 tileFailed（瓦片真挂才显示）。 */}
            {tileFailed && !staticMapUrl ? (
              <Text style={styles.mapSub}>底图暂不可用 · 显示示意路线，仍可看到起终点与走过的路</Text>
            ) : null}
            <View style={styles.statRow}>
              <View style={styles.stat}><Text style={styles.statNum}>{fmtBig(walkedM)}</Text><Text style={styles.statLabel}>已走 {walkedM >= 1000 ? 'km' : 'm'}</Text></View>
              <View style={styles.stat}><Text style={styles.statNum}>{fmtClock(elapsed)}</Text><Text style={styles.statLabel}>用时</Text></View>
              <View style={styles.stat}><Text style={styles.statNum}>{(targetM / 1000).toFixed(1)}</Text><Text style={styles.statLabel}>盲盒距离 km</Text></View>
            </View>
            <View style={styles.mapActions}>
              <TouchableOpacity style={styles.mapGhost} onPress={backToSetup}>
                <Text style={styles.mapGhostTxt}>换个距离</Text>
              </TouchableOpacity>
              <GlassCTA
                style={styles.primarySmall}
                contentStyle={styles.fullInner}
                onPress={start}
                accessibilityLabel="再抽一个"
              >
                <Text style={glassText.primary}>再抽一个</Text>
              </GlassCTA>
            </View>
          </View>
        </View>
      )}

      {phase === 'denied' && (
        <View style={styles.center}>
          <Text style={styles.h1}>需要定位权限</Text>
          <Text style={styles.lead}>盲盒散步要在你走路时读取位置和朝向，{'\n'}只在前台使用，不会后台跟踪。</Text>
          <GlassCTA
            style={styles.primary}
            contentStyle={styles.primaryInner}
            onPress={openAppSettings}
            accessibilityLabel="打开定位权限"
          >
            <Text style={glassText.primary}>打开定位权限</Text>
          </GlassCTA>
        </View>
      )}

      {/* ★ 2026-12-06 目的地打卡弹层 */}
      <WalkCheckInSheet
        visible={checkInSheetOpen}
        place={revealName ?? revealSub ?? '这一站'}
        address={revealSub}
        lat={destRef.current?.lat ?? lastFixRef.current?.lat ?? 0}
        lon={destRef.current?.lon ?? lastFixRef.current?.lon ?? 0}
        distanceM={walkedM}
        elapsedSec={elapsed}
        loop={loopActiveRef.current}
        onClose={() => setCheckInSheetOpen(false)}
        onSaved={() => setCheckInSheetOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space.screen,
  },
  h1: {
    fontSize: theme.fontSize.h1,
    fontWeight: theme.weight.semibold as any,
    color: theme.colors.textWhite,
  },
  hero: {
    width: '100%',
    height: theme.sp(52),
    borderRadius: theme.radius.card,
    marginTop: theme.sp(5),
    marginBottom: theme.sp(2),
  },
  lead: {
    fontSize: theme.fontSize.card,
    lineHeight: theme.sp(6),
    color: theme.colors.textWhite80,
    textAlign: 'center',
    marginTop: theme.sp(3),
    marginBottom: theme.sp(6),
  },
  leadSmall: {
    fontSize: theme.fontSize.card,
    color: theme.colors.textWhite70,
  },
  chipRow: { flexDirection: 'row', gap: theme.sp(2), marginBottom: theme.sp(6) },
  chip: {
    paddingHorizontal: theme.sp(4),
    paddingVertical: theme.sp(2.5),
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cardBg,
    borderWidth: 1,
    borderColor: theme.colors.ui.white22,
  },
  chipOn: { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
  chipTxt: { fontSize: theme.fontSize.card, color: theme.colors.ui.white85, fontWeight: theme.weight.semibold as any },
  chipTxtOn: { color: '#1B2240' },
  // ★ 2026-12-10：主按钮统一磨砂玻璃（外壳 GlassCTA，内边距放 contentStyle）
  primary: { borderRadius: theme.radius.pill, marginTop: theme.sp(4) },
  primaryInner: { width: '100%', paddingHorizontal: theme.sp(10), paddingVertical: theme.sp(3.5) },
  primaryTxt: { color: '#1B2240', fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any },
  ghost: {
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.ui.white30,
    paddingHorizontal: theme.sp(8),
    paddingVertical: theme.sp(3),
    marginTop: theme.sp(6),
  },
  ghostTxt: { color: theme.colors.textWhite80, fontSize: theme.fontSize.card },
  link: {
    color: theme.colors.textWhite70,
    fontSize: theme.fontSize.sm,
    marginTop: theme.sp(4),
    textDecorationLine: 'underline',
  },
  note: {
    color: theme.colors.textWhite70,
    fontSize: theme.fontSize.sm,
    textAlign: 'center',
    marginTop: theme.sp(5),
    paddingHorizontal: theme.sp(6),
    lineHeight: theme.sp(5),
  },
  err: { color: theme.colors.danger, fontSize: theme.fontSize.sm, marginTop: theme.sp(2), marginBottom: theme.sp(2) },
  // ★ FB-07：往返环线开关（选中态反白，与距离 chip 同体系）
  loopChip: {
    marginTop: theme.sp(3),
    paddingHorizontal: theme.sp(4),
    paddingVertical: theme.sp(2),
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.42)',
  },
  loopChipOn: { backgroundColor: 'rgba(255,255,255,0.92)' },
  loopChipTxt: { fontSize: theme.fontSize.sm, color: theme.colors.textWhite80 },
  loopChipTxtOn: { color: '#1B2240' },
  bigNum: {
    fontSize: theme.sp(16),
    fontWeight: theme.weight.semibold as any,
    color: theme.colors.textWhite,
    marginBottom: theme.sp(1),
  },
  statRow: { flexDirection: 'row', gap: theme.sp(6), marginTop: theme.sp(6) },
  // ★ 2026-12-04 路网转向提示卡：白底 + 墨字（与主按钮同体系，深海底上对比最强）
  turnBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.sp(3),
    alignSelf: 'center',
    maxWidth: '92%',
    marginTop: theme.sp(2),
    marginBottom: theme.sp(2),
    paddingLeft: theme.sp(4),
    paddingRight: theme.sp(4),
    paddingVertical: theme.sp(3),
    borderRadius: theme.radius.pill,
    backgroundColor: '#FFFFFF',
  },
  turnGlyph: { fontSize: theme.sp(6), color: '#1B2240', fontWeight: theme.weight.semibold as any },
  turnTitle: {
    flexShrink: 1,
    fontSize: theme.fontSize.card,
    color: '#1B2240',
    fontWeight: theme.weight.semibold as any,
  },
  turnDist: { fontSize: theme.fontSize.sm, color: '#5A6180' },
  // ★ FB-04：偏航提示条用暖色区分（深底上仍清晰），不遮住「回到路线」文案
  turnBannerWarn: { backgroundColor: '#FFE9C9' },
  // ★ FB-08：进行中实时心率/热量（小字，跟着 statRow 下面）
  liveMetricRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2), marginTop: theme.sp(3) },
  liveMetric: { fontSize: theme.fontSize.sm, color: theme.colors.textWhite80 },
  liveMetricSep: { fontSize: theme.fontSize.sm, color: theme.colors.textWhite70 },
  // ★ FB-05：手动重算路线（幽灵按钮，5 秒冷却内置在 onPress 判定里）
  refreshBtn: {
    marginTop: theme.sp(4),
    paddingHorizontal: theme.sp(5),
    paddingVertical: theme.sp(2),
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.42)',
  },
  refreshTxt: { fontSize: theme.fontSize.sm, color: theme.colors.textWhite80 },
  stat: { alignItems: 'center' },
  statNum: { fontSize: theme.sp(5), fontWeight: theme.weight.semibold as any, color: theme.colors.textWhite },
  statLabel: { fontSize: theme.fontSize.sm, color: theme.colors.textWhite70, marginTop: theme.sp(1) },
  revealCard: {
    backgroundColor: theme.colors.cardBg,
    borderRadius: theme.radius.card,
    paddingHorizontal: theme.sp(6),
    paddingVertical: theme.sp(5),
    marginTop: theme.sp(5),
    alignItems: 'center',
    borderWidth: 1,
    borderColor: theme.colors.ui.white16,
    minWidth: theme.sp(60),
  },
  revealLabel: { fontSize: theme.fontSize.sm, color: theme.colors.textWhite70, marginBottom: theme.sp(2) },
  revealName: {
    fontSize: theme.sp(6.5),
    fontWeight: theme.weight.semibold as any,
    color: theme.colors.textWhite,
    textAlign: 'center',
  },
  /* ── 结果页（一页式：地图 + 数据卡，2026-12-04）── */
  resultRoot: { flex: 1 },
  /** 数据卡滚动区：独立于地图，地图滑动 = 平移地图，这里滑动 = 滚页面 */
  resultDataScroll: { flex: 1 },
  resultScroll: { paddingBottom: theme.sp(10) },
  /** 固定顶栏容器（绝对定位在页面层，不随 ScrollView 滚动） */
  resultTop: { position: 'absolute', top: 0, left: 0, right: 0, height: MAP_TOP_PX + 28 },
  resultMapWrap: {
    width: '100%',
    overflow: 'hidden',
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
  },
  resultCard: {
    marginTop: theme.sp(3),
    marginHorizontal: theme.sp(4),
    borderRadius: theme.radius.card,
    backgroundColor: theme.colors.cardBg,
    borderWidth: 1,
    borderColor: theme.colors.cardBorder,
    paddingHorizontal: theme.sp(5),
    paddingVertical: theme.sp(5),
  },
  resultDestRow: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.sp(3) },
  resultDestCol: { flex: 1 },
  resultDest: {
    fontSize: theme.fontSize.card,
    fontWeight: theme.weight.semibold as any,
    color: theme.colors.textWhite,
    marginTop: theme.sp(1),
  },
  resultTag: {
    paddingHorizontal: theme.sp(3),
    paddingVertical: theme.sp(1),
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.ui.white12,
  },
  resultTagTxt: { fontSize: theme.fontSize.xs, color: theme.colors.textSub },
  heroRow: { flexDirection: 'row', gap: theme.sp(4), marginTop: theme.sp(5) },
  heroCell: { flex: 1 },
  heroNum: {
    fontSize: theme.fontSize.stat,
    fontWeight: theme.weight.semibold as any,
    color: theme.colors.textWhite,
  },
  heroUnit: { fontSize: theme.fontSize.sm, color: theme.colors.textSub, marginTop: theme.sp(1) },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: theme.sp(4) },
  mCell: { width: '33.33%', paddingVertical: theme.sp(3), paddingRight: theme.sp(2) },
  mLabel: { fontSize: theme.fontSize.sm, color: theme.colors.textSub },
  mValue: {
    fontSize: theme.fontSize.card,
    fontWeight: theme.weight.semibold as any,
    color: theme.colors.textWhite,
    marginTop: theme.sp(1),
  },
  mUnit: { fontSize: theme.fontSize.xs, color: theme.colors.textSub, marginTop: 1 },
  /* ── 结果页底部双按钮（2026-12-04：左右并排、等宽等高）── */
  resultActions: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: theme.sp(3),
    marginTop: theme.sp(5),
  },
  /** 次要按钮「换个距离」：描边 + 透明底 */
  actionGhost: {
    flex: 1,
    height: theme.sp(13),
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.ui.white30,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  actionGhostTxt: {
    color: theme.colors.textWhite,
    fontSize: theme.fontSize.card,
    fontWeight: theme.weight.semibold as any,
  },
  /** 主按钮「完成」：与 setup 页同一套磨砂玻璃口径 */
  actionSolid: { flex: 1, borderRadius: theme.radius.pill },
  fullInner: { width: '100%', height: theme.sp(13), paddingVertical: 0 },
  actionSolidTxt: {
    color: '#1B2240',
    fontSize: theme.fontSize.card,
    fontWeight: theme.weight.semibold as any,
  },
  /* ── 2026-12-06 目的地打卡 ── */
  checkInBlock: { marginTop: theme.sp(5) },
  checkInBtn: {
    flexDirection: 'row', alignItems: 'center', gap: theme.sp(3),
    paddingHorizontal: theme.sp(4), paddingVertical: theme.sp(3.5),
    borderRadius: theme.radius.card,
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1, borderColor: theme.colors.accentText,
  },
  checkInIcon: { color: theme.colors.accentText, fontSize: theme.sp(6) },
  checkInTxt: { flex: 1, color: theme.colors.textWhite, fontSize: theme.fontSize.card, fontWeight: theme.weight.medium as any },
  checkInArrow: { color: theme.colors.accentText, fontSize: theme.sp(6) },
  checkedBanner: {
    flexDirection: 'row', alignItems: 'center', gap: theme.sp(3),
    paddingHorizontal: theme.sp(4), paddingVertical: theme.sp(3),
    borderRadius: theme.radius.card,
    backgroundColor: theme.colors.successSoft,
    borderWidth: 1, borderColor: theme.colors.success,
  },
  checkedIcon: { color: theme.colors.success, fontSize: theme.sp(6), fontWeight: theme.weight.bold as any },
  checkedTitle: { color: theme.colors.textWhite, fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any },
  checkedSub: { color: theme.colors.textSub, fontSize: theme.fontSize.sm, marginTop: 2 },
  checkedMore: { color: theme.colors.success, fontSize: theme.fontSize.sm, paddingLeft: theme.sp(2) },
  calendarLink: { color: theme.colors.accentText, fontSize: theme.fontSize.sm, marginTop: theme.sp(3), alignSelf: 'center' },
  /* ── 行程地图终屏 ── */
  ghostMap: {
    marginTop: theme.sp(3),
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.ui.white30,
    paddingHorizontal: theme.sp(7),
    paddingVertical: theme.sp(2.5),
  },
  ghostMapTxt: { color: theme.colors.textWhite80, fontSize: theme.fontSize.card },
  mapTop: {
    position: 'absolute', top: 58, left: 24, right: 24,
    flexDirection: 'row', alignItems: 'center',
  },
  mapBack: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: theme.colors.cardBg,
    borderWidth: 1, borderColor: theme.colors.ui.white22,
    alignItems: 'center', justifyContent: 'center',
  },
  mapBackTxt: { color: theme.colors.textWhite, fontSize: 24, lineHeight: 26, marginTop: -2 },
  mapZoom: {
    paddingHorizontal: theme.sp(3),
    paddingVertical: theme.sp(1),
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cardBg,
    borderWidth: 1,
    borderColor: theme.colors.ui.white22,
  },
  mapZoomTxt: { color: theme.colors.textWhite, fontSize: theme.fontSize.xs },
  mapTitle: {
    marginLeft: 14, color: theme.colors.textWhite,
    fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any,
  },
  mapCard: {
    position: 'absolute', left: 20, right: 20, bottom: 20,
    borderRadius: theme.radius.card,
    backgroundColor: '#0A294F',
    borderWidth: 1, borderColor: theme.colors.ui.white22,
    paddingHorizontal: theme.sp(5), paddingVertical: theme.sp(4),
  },
  mapHead: {
    color: theme.colors.textWhite,
    fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any,
  },
  mapSub: {
    color: theme.colors.textWhite80,
    fontSize: theme.fontSize.sm, marginTop: theme.sp(1.5), lineHeight: theme.sp(5),
  },
  mapActions: { flexDirection: 'row', gap: theme.sp(3), marginTop: theme.sp(5) },
  mapGhost: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    borderRadius: theme.radius.pill,
    borderWidth: 1, borderColor: theme.colors.ui.white30,
    paddingVertical: theme.sp(3),
  },
  mapGhostTxt: { color: theme.colors.textWhite80, fontSize: theme.fontSize.card },
  primarySmall: { flex: 1, borderRadius: theme.radius.pill },
});
