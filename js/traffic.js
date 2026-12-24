// 港住走 · 實時路面交通：巴士、小巴塞車會遲幾多
// 路段車速：運輸署「主要幹道及道路交通數據」，每兩分鐘更新；邊條線行經邊啲路段由 tools/traffic/build.mjs 預先配對（data/traffic.json）
// 隧道車龍：運輸署「行車時間顯示器」，路段數據睇唔到嘅長車龍靠佢。但私家車時間唔等於巴士（多數有巴士線），所以淨係提示「可能遲」，唔加落到達時間
import {S, L, now} from './core.js';
const TD = 'https://resource.data.one.gov.hk/td/', VMAX = 60, VMIN = 5, OLD = 20 * 60000;
// 凌晨暢通時嘅分鐘（2026 年 11 至 12 月平日 04:00 中位數）：隧道方向 → 顯示器 → 分鐘
const FREE = {
  CHN: {H1: 4, H2: 5, H3: 5, H4: 4, H5: 5, H11: 8}, CHS: {K01: 7, K02: 4, K03: 6, K04: 4, K05: 7, K06: 4, K08: 7},
  EHN: {H1: 8, H2: 9, H4: 8, H5: 7, H11: 4}, EHS: {K08: 9, N11: 9, N12: 9, N13: 8.5},
  WHN: {H2: 8.5, H3: 9.5, H4: 9, H5: 8}, WHS: {K01: 5, K03: 10, K05: 9, K06: 7, K08: 8.5},
  LRTS: {SJ1: 8.5, SJ2: 7, SJ3: 11}, TCTS: {SJ2: 6, SJ3: 10}
};
const NAME = {CH: ['紅隧', 'Cross-Harbour Tunnel'], EH: ['東隧', 'Eastern Harbour Tunnel'], WH: ['西隧', 'Western Harbour Tunnel'], LRT: ['獅子山隧道', 'Lion Rock Tunnel'], TCT: ['大老山隧道', 'Tate’s Cairn Tunnel']};
let map = null, mapJob = null, speed = new Map(), queue = {}, at = 0, tried = 0, job = null;
const T = (d, t) => Date.parse(`${d}T${t}+08:00`);
const text = u => fetch(u, {cache: 'no-store', signal: AbortSignal.timeout?.(12000)}).then(r => { if (!r.ok) throw new Error(r.status); return r.text(); });
const loadMap = () => map ? Promise.resolve() : (mapJob ||= fetch('data/traffic.json').then(r => r.json()).then(d => {
  const hop = new Map(); map = {seg: d.seg, ref: d.ref, raw: d.hop, hop, tun: d.tun};
}).finally(() => { mapJob = null; }));
export function readSpeeds(x){
  const d = /<date>([\d-]+)<\/date>\s*<time>([\d:]+)</.exec(x), m = new Map(); if (!d) return {t: 0, m};
  for (const [, id, v, ok] of x.matchAll(/<segment_id>(\d+)<\/segment_id>\s*<speed>([\d.]+)<\/speed>\s*<valid>(\w)/g)) if (ok === 'Y') m.set(+id, +v);
  return {t: T(d[1], d[2]), m};
}
// 每條隧道每個方向：幾塊顯示牌各自慢咗幾多，取中位數
export function readQueues(x, t0 = now()){
  const got = new Map(), out = {};
  for (const b of x.split('</jtis_journey_time>')) {
    const g = k => new RegExp(`<${k}>([^<]*)<`).exec(b)?.[1];
    if (g('JOURNEY_TYPE') === '1' && +g('JOURNEY_DATA') > 0 && t0 - Date.parse(g('CAPTURE_DATE') + '+08:00') < OLD) got.set(g('DESTINATION_ID') + ' ' + g('LOCATION_ID'), +g('JOURNEY_DATA'));
  }
  for (const [k, base] of Object.entries(FREE)) {
    const v = Object.entries(base).map(([s, b]) => got.has(k.slice(0, -1) + ' ' + s) ? got.get(k.slice(0, -1) + ' ' + s) - b : null).filter(z => z != null).sort((a, b) => a - b);
    if (v.length) out[k] = Math.max(0, Math.round(v[v.length >> 1]));
  }
  return out;
}
// 有搭巴士先會叫：三分鐘內唔會再問；wait = 最多等幾耐
export function loadTraffic(wait = 2500){
  if (!job && navigator.onLine && now() - tried > 180000) {
    tried = now();
    job = Promise.all([loadMap(), text(TD + 'traffic-detectors/irnAvgSpeed-all.xml').then(x => { const r = readSpeeds(x); if (r.m.size > 500) { speed = r.m; at = r.t; } }), text(TD + 'jss/Journeytimev2.xml').then(x => { queue = readQueues(x); }).catch(() => { queue = {}; })])
      .catch(() => {}).finally(() => { job = null; });
  }
  return job ? Promise.race([job, new Promise(f => setTimeout(f, wait))]) : Promise.resolve();
}
const keyOf = (r, co) => `${r.gtfsId}-${co}-${String(r.bound?.[co] || '').slice(-1)}/${(r.stops[co] || []).length}`;
const hopsOf = k => { if (!map) return null; if (map.raw[k]?.[0] === '=') k = map.raw[k].slice(1); if (!map.hop.has(k)) map.hop.set(k, map.raw[k] ? map.raw[k].split(',').map(h => h ? h.split(' ').map((v, i) => parseInt(v, 36) * (i % 2 ? 20 : 1)) : []) : null); return map.hop.get(k); };
// 由第 i 個站坐到第 j 個站，而家比平日日間慢幾多分鐘（快過平時就當冇分別，寧願早到）
export function jamMin(r, co, i, j){
  if (j == null || !r?.gtfsId || now() - at > OLD) return 0;
  const h = hopsOf(keyOf(r, co)); if (!h) return 0;
  let d = 0;
  for (let k = i; k < j; k++) for (let n = 0, a = h[k] || []; n < a.length; n += 2) { const v = speed.get(map.seg[a[n]]); if (v != null) d += a[n + 1] * .06 * (1 / Math.min(VMAX, Math.max(VMIN, v)) - 1 / Math.min(VMAX, Math.max(VMIN, map.ref[a[n]]))); }
  return d >= 1 ? Math.round(d) : 0;
}
// 呢程會過嘅隧道，如果車龍比暢通時慢 5 分鐘或以上：{name, add}
export function tunnelJam(r, co, i, j){
  const s = map && r?.gtfsId && map.tun[keyOf(r, co)]; if (!s || j == null) return null;
  let best = null;
  for (const x of s.split(',')) { const [h, k] = x.split(':'), add = queue[k]; if (+h >= i && +h < j && add >= 5 && (!best || add > best.add)) best = {name: L(...NAME[k.slice(0, -1)]), add}; }
  return best;
}
export const isRoad = co => ['kmb', 'ctb', 'nlb', 'gmb', 'lrtfeeder'].includes(co);
