/**
 * walkPoiCache —— 运动盲盒 POI 搜索结果的本地持久化缓存（2026-12-03）。
 *
 * 背景：★ 2026-12-04 起搜索源已换成免 key 的 Overpass / Nominatim（零配额零费用）。
 *   本地二级缓存依然保留 —— 它同时降低了公共实例的请求压力。
 * 盲盒每开一盒最多 4 轮 × 3 关键词 = 12 次搜索，一天开十几盒就打满（status=121），
 * 打满后目的地退化成裸坐标。缓存命中时不再打 API，把有效开盒数放大数倍。
 *
 * 存储：复用 expo-sqlite 的 mira.db（与 sportLog/foodAi/quickCheckStore 同源）。
 * 粒度：出发点 0.01° 网格（约 1km）× 关键词 → 原始 POI 数组 JSON。
 * TTL：7 天（POI 变动慢）；容量上限 300 条，超出按最旧淘汰。
 * 失败结果（status≠0，含限额 121）绝不写缓存，避免把坏状态固化。
 */
import * as SQLite from 'expo-sqlite';

const DB = 'mira.db';
const TABLE = 'walk_poi_cache';
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ROWS = 300;
const CELL_DEG = 0.01;

type Row = { keyword: string; payload: string; fetched_at: number };

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const d = await SQLite.openDatabaseAsync(DB);
      await d.execAsync(
        `CREATE TABLE IF NOT EXISTS ${TABLE} (` +
          'cell TEXT NOT NULL, keyword TEXT NOT NULL, payload TEXT NOT NULL, ' +
          'fetched_at INTEGER NOT NULL, PRIMARY KEY(cell, keyword))',
      );
      return d;
    })().catch((e) => {
      dbPromise = null; // 初始化失败下次重试，不永久锁死
      throw e;
    });
  }
  return dbPromise;
}

/** 经纬度 → 0.01° 网格键（同一网格内复用搜索结果） */
export function poiCellKey(lat: number, lon: number): string {
  const la = Math.floor(lat / CELL_DEG);
  const lo = Math.floor(lon / CELL_DEG);
  return `${la},${lo}`;
}

/** 读缓存：未命中 / 过期 / 数据损坏一律返回 null。 */
export async function readPoiCache(
  lat: number,
  lon: number,
  keyword: string,
): Promise<any[] | null> {
  try {
    const db = await getDb();
    const cell = poiCellKey(lat, lon);
    const row = await db.getFirstAsync<Row>(
      `SELECT keyword, payload, fetched_at FROM ${TABLE} WHERE cell=? AND keyword=?`,
      [cell, keyword],
    );
    if (!row) return null;
    if (Date.now() - row.fetched_at > TTL_MS) {
      await db.runAsync(`DELETE FROM ${TABLE} WHERE cell=? AND keyword=?`, [cell, keyword]);
      return null;
    }
    const parsed = JSON.parse(row.payload);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null; // 缓存不可用时静默降级为在线搜索
  }
}

/** 写缓存：只接受成功响应（调用方保证 status=0）；失败绝不落库。 */
export async function writePoiCache(
  lat: number,
  lon: number,
  keyword: string,
  data: any[],
): Promise<void> {
  try {
    const db = await getDb();
    const cell = poiCellKey(lat, lon);
    await db.runAsync(
      `INSERT INTO ${TABLE}(cell, keyword, payload, fetched_at) VALUES(?,?,?,?) ` +
        'ON CONFLICT(cell, keyword) DO UPDATE SET payload=excluded.payload, fetched_at=excluded.fetched_at',
      [cell, keyword, JSON.stringify(data), Date.now()],
    );
    // 容量淘汰：超出上限删最旧的
    await db.runAsync(
      `DELETE FROM ${TABLE} WHERE rowid IN (` +
        `SELECT rowid FROM ${TABLE} ORDER BY fetched_at ASC LIMIT MAX(0, (SELECT COUNT(*) FROM ${TABLE}) - ?))`,
      [MAX_ROWS],
    );
  } catch {
    // 写缓存失败不影响主流程
  }
}

/** 仅供测试/诊断：缓存条数（真机 E2E 用） */
export async function poiCacheCount(): Promise<number> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${TABLE}`);
    return row?.n ?? 0;
  } catch {
    return -1;
  }
}
