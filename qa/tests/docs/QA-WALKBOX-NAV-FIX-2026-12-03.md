# QA · 运动盲盒导航修复（2026-12-03 晚 · v207/1.6.55）

## 用户原始反馈（真机实测）
> 目的地还是坐标系没有地名；箭头不灵敏、方向完全不是人能走的方向；
> 终点地图没有起始点/终点标记，走过的路线也没有标记，很难完成。

## 三根因（全部复现实锤）

| # | 现象 | 根因 | 复现方式 |
|---|------|------|----------|
| 1 | 目的地只有裸坐标 | 腾讯 key 日配额打满（status 121）→ POI 搜索全挂回退随机落点；旧取名链 Nominatim（境外源）国内超时 → 裸坐标展示 | curl 直打腾讯 API 返回 121 |
| 2 | 终点地图全蓝空白 | Android WebView WebGL 不可用时 TMap.Map 构造器抛错（isWebGL2 null），叠加层全没画 | 无头 Chrome --disable-gpu 复现同款全蓝；开 WebGL 后渲染全正常 |
| 3 | 箭头方向乱/不灵敏 | 磁力计 atan2 平持近似（无倾斜补偿）+ 无 GPS 航迹向融合 + ±180° 解卷绕缺失 + 弹簧过钝 | 代码审查 + 合成向量测试 |

## 修复内容（v207/1.6.55）

### Worker（mira-ring-sync，已部署 version 9b2cdba6）
- walk-proxy.js：多 key 池（TENCENT_MAP_KEY + KEY2/3/4，121 的 key 冷却 2 小时自动轮换）
- 新增 POST /v1/public/walk-reverse 逆地理取名（腾讯 geocoder + D1 500m 网格缓存 7 天）
- 已验证：端点接线正确（当前配额未重置返回 502+121 属预期；0 点重置或加备用 key 后自动恢复）

### 客户端（mira-app）
1. src/lib/compass.ts（新）：倾斜补偿罗盘 + 解卷绕 + 低通。单测 11/11（esbuild 转译跑合成向量）。
2. walkBff.ts：+bffWalkReverse。
3. walkPoi.ts：BFF 失败/空结果 → 模块级熔断 10 分钟。
4. WalkBoxScreen.tsx：
   - 取名降级链：POI 名 → BFF 逆地理 → 方位描述「出发点东北方向 约2.1公里处」，移除 Nominatim 与裸坐标
   - 落盒路线重试 4→2
   - 箭头：GPS 航迹向优先（步长≥8m 记录、20 秒内有效）+ 倾斜补偿罗盘兜底 + 解卷绕/低通 + 弹簧提速（tension 60→140）
5. walkBoxMapHtml.ts：三道兜底闸（WebGL 预检 + try/catch + 6s 超时）→ 内嵌 SVG 示意图，地图永不空白。
   双场景 E2E：禁 GPU → SVG 完整；swiftshader → 真实腾讯底图+路线+标记。
6. AuthGate.tsx：+QA 深链 miraringfashion://dev/walkmap（种子假会话直接开地图页）。

## 待真机验收清单（装上 v207 后）
- [ ] dev/walkmap 深链开地图页：起/终标记 + 路线显示（地图或 SVG 均可，不允许全蓝）
- [ ] 真实开盒（0 点配额重置后）：目的地显示地名，不再有裸坐标
- [ ] 走动时箭头跟随人行进方向，静止/起步罗盘方向一致（前倾/侧倾也指对）
- [ ] 配额打满场景开盒等待明显缩短

## 遗留
- 多 key 完全生效需腾讯控制台再建 1 个 key → npx wrangler secret put TENCENT_MAP_KEY2

## 追加（23:45 用户反馈「要真实地图不要示意图」）
- 渲染链升级为三级：GL JS 矢量图（有 WebGL）→ 腾讯静态地图 API 真实底图 <img>（无 WebGL，免 GPU）→ SVG 示意图（静态图加载失败最后防线）。
- 静态地图 URL 格式已过腾讯参数校验（官方 markers/path 格式）；当前配额 121 → 今晚真机仍显示 SVG（降级正确），**0 点配额重置后自动显示真实底图**。
- 无头 Chrome 三链路验证：img 可加载→整屏图片 ✓；img 失败→自动切 SVG ✓；起标记底部留白修复（H-320→H-430）✓。
- 真机 v207c：路线/起终标记/标签齐全，起标记不再被信息卡遮挡。
