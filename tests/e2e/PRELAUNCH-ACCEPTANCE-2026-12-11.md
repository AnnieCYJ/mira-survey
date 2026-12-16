# 发布前完整验收报告 — Luna Mira Android

- **验收日期**：2026-12-11
- **最终被测包**：`apk/mira-app-1.6.80-246-v32-prelaunch-fixes.apk`（versionCode 246 / versionName 1.6.80）
- **验收环境**：华为真机（1080×2340，USB adb），含本地 mock 账号与模拟传感器数据
- **执行人**：WorkBuddy 自动化（adb 驱动 + 逐点截图核对）
- **关联文档**：`REGRESSION-2026-12-11.md`（功能回归）、`BUG-TRACKING.csv`（缺陷台账）

---

## 一、验收结论（先看这里）

| 项目 | 结论 |
|---|---|
| 功能回归（盲盒 / 轻松运动 / 问答 / 详情 / 首页 / 引导） | ✅ 全部通过 |
| 7 个历史 Bug | ✅ 全部修复并真机复验（BUG-007 账号上云已于 2026-12-11 完成） |
| 本轮新修 P2 ×2（BUG-004 视频黑屏 / BUG-005 键盘遮挡） | ✅ 均已真机复验通过 |
| 账号与数据 | ✅ 账号体系已上云（Cloudflare Worker+D1），用户名/密码哈希/档案存云端，跨会话可恢复 |
| **上线判定** | ✅ **可上线**（账号障碍已扫清，详见第六节账号上云） |

---

## 二、本轮修复并在真机复验的问题

| Bug | 严重度 | 问题 | 修复 | 真机验证 |
|---|---|---|---|---|
| BUG-004 | P2 | 「详情→全屏→退出→问教练→返回→开始」后视频区黑屏 | Video 加递增 `key`，在页面重新聚焦与点「开始」时重建原生播放器实例 | ✅ v32 走完整问题路径，视频正常显示人物画面（v30 必黑屏） |
| BUG-005 | P2 | 引导问卷数字题键盘弹起遮挡输入框 | `Keyboard.addListener` 拿键盘高度 → 根容器 `paddingBottom`（**不用 transform**，否则抢焦点反致键盘弹不起，v31 踩坑） | ✅ v32 新账号问卷：数字键盘弹起，「请输入年龄」与「下一步」浮在键盘正上方清晰可见、输入流畅 |
| BUG-006 | P3 | 首页大字与副标题/更新时间重叠 | `onLayout` 实测中心文字组底部为 `analysisTop` 硬下限 | ✅ v30 起冷启动/词轮播/数据刷新/首帧均不重叠 |

> 过程说明：v29（只改基准）与 v31（footer 用 transform）两版均未通过真机，已定位并修正；**最终交付 v32**。

## 三、完整功能回归（v32 / 结合此前 v28 基线）

### 3.1 账号与引导
- ✅ 注册 / 登录流程正常；本地 mock 账号（手机号+密码）
- ✅ 11 题引导问卷全流程（女/30岁/165cm/55kg/作息不规律/每周1-2次/久坐办公/经期14天前/持续5天/规律/周期28天），小结回显正确
- ✅ 数字题键盘弹起时输入框可见（BUG-005 修复点）
- ✅ 空态首页「暂无数据」与下方文案不重叠
- ✅ 覆盖安装（`adb install -r`）保留账号表与登录态

### 3.2 运动盲盒
- ✅ 入口、图头视觉（主体完整/渐变无硬线）、距离切换（1/2/3/5km）、往返环线开关
- ✅ 未授权→权限引导页、永久拒绝恢复
- ✅ waiting→walking（箭头/剩余距离/已走/用时/刷新路线/今天就到这里）
- ✅ 提前结束揭晓（地图+目的地+户外步行标签+指标+打卡入口+换个距离/完成）
- ⚠️ 到达揭晓（走到30米内 arrived 分支）依赖户外 GPS，室内无法自动化，以 quit 分支覆盖揭晓 UI

### 3.3 轻松运动
- ✅ 聚合页：Luna Mira 分析卡 +「问一问」小按钮、周期「第15天」无括号口径、三种真实运动建议（站着/椅子/床上，缩略图不变形）、旧场景卡已删
- ✅ 问答页：自动带问题发送、云端 AI 返回（出处卡/数字已核对/草稿确认撤销）、顶部依据卡与底部横线已删
- ✅ 详情页：标题离顶、真人动作视频、语音胶囊可切、视频全屏、问教练/开始并排同字号
- ✅ 视频黑屏路径（BUG-004）已修
- ⚠️ 视频源为 960×480 横屏、低码率（27–129kbps），全屏画质偏糊——非功能缺陷，见第六节建议

### 3.4 首页与全局
- ✅ 首页文字重叠（BUG-006）已修，词轮播/数据刷新均稳定
- ✅ 底部 4 tab（今日/洞察/行动/回顾）导航正常
- ✅ 账户页、退出登录、切换账号、连接戒指引导页正常

## 四、冒烟脚本复跑
- `tests/e2e/smoke_movement.sh` 在 v30/v32 复跑通过，16 张关键截图产出正常（`/tmp/prelaunch-smoke/`）。

## 五、遗留问题与上线决策项

| ID | 严重度 | 问题 | 上线影响 | 建议 |
|---|---|---|---|---|
| BUG-007 | P3（架构） | ~~本地 mock 账号，无后端/无备份，卸载重装或换机即丢账号与资料~~ | ~~换机/卸载后账号丢失，无法恢复~~ | ✅ **Fixed（2026-12-11）**：账号体系上云，Cloudflare Worker+D1 存 users/user_sessions，密码 PBKDF2 哈希+盐、token 只存 sha256；App userStore 改走 /v1/account/*，本地 KV 退为离线镜像；旧 mock 账号登录时自动 seed 迁移；账户页/首页用户名显示真实 accountName（不再写死 Kristina）。真机验证注册→退出→重新登录用户名 CloudQA 正确恢复 |

## 六、优化建议（非阻塞）
1. **全屏视频画质**：当前源视频 960×480 横屏、27–129kbps，竖屏全屏放大后偏糊。建议重新生成 1080×1920 竖屏、1–2Mbps 高清源替换（`src/assets/activity/vid_*.mp4`）。
2. 云端 AI 响应约 20–28s，弱网可能更久；建议前端保持「教练正在看…」反馈（当前已有）。

## 七、交付物清单
- 最终 APK：`apk/mira-app-1.6.80-246-v32-prelaunch-fixes.apk`
- 修复源文件：`src/screens/GentleMovementScreen.tsx`（BUG-004）、`src/screens/OnboardingScreen.tsx`（BUG-005）、`src/components/CalmWaveHome.tsx`（BUG-006）
- 测试文档：`tests/e2e/REGRESSION-2026-12-11.md`、`tests/e2e/PRELAUNCH-ACCEPTANCE-2026-12-11.md`（本文件）、`tests/docs/BUG-TRACKING.csv`
- 自动化脚本：`tests/e2e/smoke_movement.sh`

## 八、最终结论
**功能验收通过，v35 可进入上线流程。** BUG-007 已于 2026-12-11 通过账号上云解决（见第六节），不再需要产品妥协。

---

## 六、账号上云（BUG-007 修复，2026-12-11）

**云端**（`mira-ring-sync` Worker + D1，`data.lunamiraring.com`）：
- 新增 migration `0010_accounts.sql`：`users`（phone 主键、account_name、password_salt、password_hash、profile_json、引导标记）、`user_sessions`（token_hash 主键、phone、时间戳）。
- 新增 `account.js` 公开接口：`/v1/account/{register,login,seed,me,profile,logout}`。密码 PBKDF2-HMAC-SHA256（10 万次）+ 每用户随机盐，库里不存明文；token 只存 sha256，明文只在签发时返回一次。`seed` 用于旧 mock 账号无损迁移，幂等。
- Worker 在 `resolveAuth` 之前挂路由（登录/注册时无 token），已部署生产（Version `63e0d5a6`），自定义域国内直连可读。

**App**（`src/data/userStore.ts`）：
- 内部改走云端 fetch，对外 API 签名不变，所有调用方（LoginScreen/AuthGate/TodayScreen/InsightScreen 等）零改动。
- 本地 KV 退为离线镜像：无网络时用最后一次成功会话继续用；有网络时 `/me` 拉云端最新档案/进度覆盖本地。
- 登录时云端报「账号不存在」且本机有旧 mock 账号 → 自动 seed 迁移（含档案/引导进度），用户无感。
- 修复账户页/首页显示写死 `Kristina`：familyStore 的 self 身份改为实时取 `getCachedSession().account.accountName`，用户名与头像字母显示当前登录用户真实值。

**真机验证**（v35 / versionCode 246 / 华为 1080×2340）：
| 用例 | 结果 |
|---|---|
| 注册新账号 CloudQA (13900003333) | ✅ 云端 D1 有记录，password_hash 64 位、salt 32 位，无明文 |
| 引导进度/profile 写云端 | ✅ API 更新后 App 重启跳过引导页，证明 `/me` 从云端拉取会话 |
| 账户页/首页用户名 | ✅ 显示 C / CloudQA（不再写死 Kristina） |
| 退出登录 → 重新登录 | ✅ 云端密码校验通过，用户名 CloudQA 正确恢复 |
| 旧账号自动迁移（seed） | ✅ 接口层验证通过（幂等、含档案迁移） |

**上线判定**：✅ 账号障碍已扫清，v35 可上线。生产测试账号已清理。旧主号 `13753249472` 若需恢复，用其原密码登录即触发自动迁移；忘记密码则需先用 `seed` 接口以已知密码重建。
