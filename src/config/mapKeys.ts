/**
 * 地图服务配置（合规要求：国内地图只用腾讯 / 高德 / 百度 / 天地图）。
 *
 * 本项目默认用腾讯地图 GL JS。前端代码里禁止写死真实 key，
 * 发版前请把下面的占位符替换为你自己在「腾讯位置服务开放平台」申请的 key，
 * 同时在控制台配置对应的 Referer / 包名白名单。
 *
 * 申请入口：https://lbs.qq.com/dev/console/application/mine
 */
export const TENCENT_MAP_KEY =
  'Please apply for your own key at Tencent LBS Open Platform and replace this placeholder';

export function hasTencentMapKey() {
  return !TENCENT_MAP_KEY.includes('Please apply');
}
