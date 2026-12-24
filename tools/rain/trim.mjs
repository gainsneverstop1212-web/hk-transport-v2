// 天文台格網降雨臨近預報 → 淨係香港範圍嘅細 JSON（俾 js/rain.js 用）
// 用法：node tools/rain/trim.mjs rain.json
import {writeFile} from 'node:fs/promises';
const SRC = 'https://data.weather.gov.hk/weatherAPI/hko_data/F3/Gridded_rainfall_nowcast.csv';
const BOX = {s: 22.13, n: 22.58, w: 113.82, e: 114.45};
const T = s => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:00+08:00`);

const res = await fetch(SRC, {signal: AbortSignal.timeout(60000)});
if (!res.ok) throw new Error('天文台回應 ' + res.status);
const rows = (await res.text()).split(/\r?\n/).slice(1).map(l => l.split(',')).filter(c => c.length === 5 && +c[2] >= BOX.s && +c[2] <= BOX.n && +c[3] >= BOX.w && +c[3] <= BOX.e);
const uniq = i => [...new Set(rows.map(c => c[i]))].sort();
const ends = uniq(1), lats = uniq(2), lngs = uniq(3);
if (!ends.length || rows.length !== ends.length * lats.length * lngs.length) throw new Error(`格數唔啱：${rows.length}`);
const v = ends.map(() => new Array(lats.length * lngs.length).fill(0));
for (const [, e, la, ln, mm] of rows) v[ends.indexOf(e)][lats.indexOf(la) * lngs.length + lngs.indexOf(ln)] = Math.max(0, Math.round(+mm * 10));   // 單位 0.1 毫米
await writeFile(process.argv[2] || 'rain.json', JSON.stringify({updated: T(rows[0][0]), ends: ends.map(T), lats: lats.map(Number), lngs: lngs.map(Number), v}));
console.log(`✓ ${lats.length}×${lngs.length} 格，${ends.length} 個時段`);
