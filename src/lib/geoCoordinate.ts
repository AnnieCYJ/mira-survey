/**
 * WGS84 → GCJ-02（火星坐标）转换。
 * 国内地图（腾讯 / 高德 / 百度）底图与覆盖物都必须使用 GCJ-02；
 * 手机 Geolocation 返回的是 WGS84，直接画会整体偏移几百米。
 *
 * 算法为公开标准实现，境外的经纬度原样返回（GCJ 只覆盖中国境内）。
 */

const PI = Math.PI;
const A = 6378245.0;
const EE = 0.00669342162296594323;

export type LatLon = { lat: number; lon: number };

function outOfChina(lat: number, lon: number) {
  return !(lon > 73.66 && lon < 135.05 && lat > 3.86 && lat < 53.55);
}

function transformLat(x: number, y: number) {
  let ret = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  ret += ((20 * Math.sin(y * PI) + 40 * Math.sin((y / 3) * PI)) * 2) / 3;
  ret += ((160 * Math.sin((y / 12) * PI) + 320 * Math.sin((y * PI) / 30)) * 2) / 3;
  return ret;
}

function transformLng(x: number, y: number) {
  let ret = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  ret += ((20 * Math.sin(x * PI) + 40 * Math.sin((x / 3) * PI)) * 2) / 3;
  ret += ((150 * Math.sin((x / 12) * PI) + 300 * Math.sin((x / 30) * PI)) * 2) / 3;
  return ret;
}

export function wgs84ToGcj02(p: LatLon): LatLon {
  if (outOfChina(p.lat, p.lon)) return { lat: p.lat, lon: p.lon };

  const dLat = transformLat(p.lon - 105, p.lat - 35);
  const dLng = transformLng(p.lon - 105, p.lat - 35);
  const radLat = (p.lat / 180) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);

  const lat = p.lat + (dLat * 180) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  const lon = p.lon + (dLng * 180) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  return { lat, lon };
}
