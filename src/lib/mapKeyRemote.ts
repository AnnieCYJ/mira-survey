/**
 * 运行时读取腾讯地图 key：真实 key 存于 Cloudflare Worker secret，
 * 源码仓库中不保留任何可用 key。
 *
 * Worker 端点：GET https://data.lunamiraring.com/v1/public/map-key
 * 未配置 secret 时返回 { key: '', ok: false }，App 自动回退本地 SVG 路线图。
 */
import { BACKEND_BASE_URL } from '../config';
import { TENCENT_MAP_KEY } from '../config/mapKeys';

const ENDPOINT = `${BACKEND_BASE_URL.replace(/\/$/, '')}/v1/public/map-key`;

let cachedKey: string | null = null;

/** 读取 key（内存缓存，失败回退占位符 → 触发 SVG 降级图）。 */
export async function getMapKey(): Promise<string> {
  if (cachedKey !== null) return cachedKey;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    let key = '';
    try {
      const res = await fetch(ENDPOINT, { signal: ctrl.signal });
      if (res.ok) {
        const data = (await res.json()) as { key?: string; ok?: boolean };
        key = typeof data.key === 'string' ? data.key.trim() : '';
      }
    } finally {
      clearTimeout(timer);
    }
    cachedKey = key || TENCENT_MAP_KEY;
  } catch {
    cachedKey = TENCENT_MAP_KEY;
  }
  return cachedKey;
}

/** 当前是否已有可用 key（供 UI 提示用）。 */
export function isRemoteMapKey(key: string): boolean {
  return key.trim().length > 0 && !key.includes('Please apply');
}
