// 港住走 · 落雨提示
// 天文台「格網降雨臨近預報」：未來兩個鐘，每半個鐘一格。原檔 2.7 MB 而且唔俾網頁直接讀，
// 所以由 GitHub Actions（.github/workflows/rain.yml）剪細淨係香港範圍，放喺 rain-data 分支。
// 成份格網一齊下載、喺手機度搵你嗰格，所以唔會將你嘅位置傳出去。
// 攞唔到或者太舊：改用天文台今日天氣預測一句。
import {S, now} from './core.js';
const GRID = 'https://raw.githubusercontent.com/gainsneverstop1212-web/hk-transport-v2/rain-data/rain.json';
let grid = null, gAt = 0, text = '', tAt = 0, job = null;

async function load(){
  if (Date.now() - gAt > 600000) {
    gAt = Date.now();
    try { const r = await fetch(GRID); grid = r.ok ? await r.json() : null; } catch { grid = null; }
  }
  if (!fresh() && Date.now() - tAt > 1800000) {
    tAt = Date.now();
    try {
      const d = await fetch(`https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=flw&lang=${S.set.lang === 'en' ? 'en' : 'tc'}`).then(r => r.json());
      text = String(d.forecastDesc || '').split(/[。.](?:\s|$|(?=[^\d]))/)[0].trim();
    } catch { text = ''; }
  }
}
const fresh = () => !!grid?.v && grid.ends[grid.ends.length - 1] > now() + 1200000;
const near = (a, x) => a.reduce((b, v, i) => Math.abs(v - x) < Math.abs(a[b] - x) ? i : b, 0);
// {b: [{t0, t1, mm}]}（有格網）或者 {text}（得一句預測）
export async function rainAt(p){
  await (job ||= load().finally(() => { job = null; }));
  if (p && fresh()) {
    const k = near(grid.lats, p.lat) * grid.lngs.length + near(grid.lngs, p.lng);
    const b = grid.ends.map((t1, i) => ({t0: t1 - 1800000, t1, mm: grid.v[i][k] / 10})).filter(x => x.t1 > now());
    if (b.length > 1) return {b};
  }
  return text ? {text} : null;
}
