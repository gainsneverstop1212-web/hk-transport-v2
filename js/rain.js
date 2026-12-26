// 港住走 · 落雨提示
// 天文台「格網降雨臨近預報」：未來兩個鐘，每半個鐘一格。原檔 2.7 MB 而且唔俾網頁直接讀，
// 所以由 GitHub Actions（.github/workflows/rain.yml）剪細淨係香港範圍，放喺 rain-data 分支。
// 成份格網一齊下載、喺手機度搵你嗰格，所以唔會將你嘅位置傳出去。
// 攞唔到或者太舊：改用天文台今日天氣預測一句。
import {S, now} from './core.js';
const GRID = 'https://raw.githubusercontent.com/gainsneverstop1212-web/hk-transport-v2/rain-data/rain.json';
// 天文台各區過去一小時雨量（實況，網頁直接攞到）；用最近嘅地區中心配對
const AREA = [['中西區', 'Central & Western', 22.282, 114.145], ['灣仔', 'Wan Chai', 22.276, 114.182], ['東區', 'Eastern', 22.279, 114.225], ['南區', 'Southern', 22.243, 114.160], ['油尖旺', 'Yau Tsim Mong', 22.309, 114.170], ['深水埗', 'Sham Shui Po', 22.332, 114.158], ['九龍城', 'Kowloon City', 22.323, 114.187], ['黃大仙', 'Wong Tai Sin', 22.342, 114.200], ['觀塘', 'Kwun Tong', 22.315, 114.226], ['葵青', 'Kwai Tsing', 22.354, 114.110], ['荃灣', 'Tsuen Wan', 22.371, 114.113], ['屯門', 'Tuen Mun', 22.394, 113.975], ['元朗', 'Yuen Long', 22.445, 114.022], ['北區', 'North', 22.496, 114.135], ['大埔', 'Tai Po', 22.451, 114.166], ['沙田', 'Sha Tin', 22.383, 114.190], ['西貢', 'Sai Kung', 22.330, 114.262], ['離島區', 'Islands', 22.285, 113.945]];
let wet = null, wAt = 0;
let grid = null, gAt = 0, text = '', tAt = 0, job = null;

async function load(){
  if (Date.now() - gAt > 600000) {
    gAt = Date.now();
    try { const r = await fetch(GRID); grid = r.ok ? await r.json() : null; } catch { grid = null; }
  }
  if (!fresh() && Date.now() - wAt > 600000) {
    wAt = Date.now();
    try { const d = await fetch('https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc').then(r => r.json()); wet = Date.parse(d.rainfall.endTime) > now() - 5400000 ? new Map(d.rainfall.data.map(x => [x.place, +x.max || 0])) : null; } catch { wet = null; }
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
  const cl = Math.cos(22.35 * Math.PI / 180), d2 = x => (x[2] - p.lat) ** 2 + ((x[3] - p.lng) * cl) ** 2, a = p && wet ? AREA.reduce((m, x) => d2(x) < d2(m) ? x : m) : null, mm = a ? wet.get(a[0]) || 0 : 0;
  return text || mm >= 1 ? {text, wet: mm >= 1 ? {mm, zh: a[0], en: a[1]} : null} : null;
}
