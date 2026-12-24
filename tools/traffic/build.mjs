// 港住走 · 將運輸署「道路網絡路段」同巴士走線配對，整成 data/traffic.json（俾 js/traffic.js 用）
// 用法：node tools/traffic/build.mjs <路段位置 segs.json> <巴士走線資料夾> <routeFareList.min.json> <平日車速 XML…>
// 路段位置：運輸署「道路網絡（第二代）」道路中心線；巴士走線：hkbus/route-waypoints；車速：運輸署「主要幹道及道路交通數據」
// 輸出：seg = 路段編號、ref = 平日日間正常車速（公里）、hop = {gtfsId-公司-方向/站數: 每個站之間行經 [路段次序, 米…]}（「=」開頭即係同另一條一樣）
import fs from 'node:fs';
const [segF, wpDir, dbF, ...speeds] = process.argv.slice(2);
const SEG = JSON.parse(fs.readFileSync(segF, 'utf8')), DB = JSON.parse(fs.readFileSync(dbF, 'utf8'));
const LA = 111195, LO = 111195 * Math.cos(22.35 * Math.PI / 180), xy = ([lng, lat]) => [(lng - 114) * LO, (lat - 22) * LA];
const STEP = 20, NEAR = 18, CELL = 60, ANG = Math.cos(28 * Math.PI / 180);
const walk = (pts, step) => { const out = []; let d = 0, next = 0; for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!L) continue; const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; while (next <= d + L) { const k = next - d; out.push([a[0] + u[0] * k, a[1] + u[1] * k, u[0], u[1], next]); next += step; } d += L; } out.len = d; return out; };
// 平日日間正常車速：幾個時段嘅中位數
const ref = new Map(); for (const f of speeds) for (const [, id, v, ok] of fs.readFileSync(f, 'utf8').matchAll(/<segment_id>(\d+)<\/segment_id><speed>([\d.]+)<\/speed><valid>(\w)/g)) if (ok === 'Y') (ref.get(id) || ref.set(id, []).get(id)).push(+v);
const grid = new Map();
for (const [id, s] of Object.entries(SEG)) { if (!ref.has(id)) continue; for (const [x, y, ux, uy] of walk(s.c.map(xy), 8)) { const k = Math.floor(x / CELL) + ':' + Math.floor(y / CELL); (grid.get(k) || grid.set(k, []).get(k)).push({id, x, y, ux, uy, both: s.d === '1'}); } }
const match = (x, y, ux, uy, last) => { let best = null, bd = NEAR; const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const p of grid.get((cx + i) + ':' + (cy + j)) || []) { const c = p.ux * ux + p.uy * uy; if ((p.both ? Math.abs(c) : c) < ANG) continue; const d = Math.hypot(p.x - x, p.y - y) - (p.id === last ? 5 : 0); if (d < bd) { bd = d; best = p.id; } } return best; };
// 隧道：巴士走線先後經過兩邊洞口，就知道邊一程過隧道、向邊個方向（N 北行、S 南行）
const TUN = {CH: [[114.1815, 22.2845], [114.1812, 22.3018]], EH: [[114.2145, 22.2910], [114.2345, 22.3018]], WH: [[114.1455, 22.2895], [114.1600, 22.3035]], LRT: [[114.1813, 22.3460], [114.1740, 22.3585]], TCT: [[114.2080, 22.3440], [114.2105, 22.3790]]};
const gate = Object.entries(TUN).map(([k, v]) => [k, v.map(xy)]);
const tunOf = S => { const out = []; for (const [k, [a, b]] of gate) { const nr = p => { let m = 0, d = Infinity; S.forEach((q, i) => { const z = Math.hypot(q[0] - p[0], q[1] - p[1]); if (z < d) { d = z; m = i; } }); return d < 260 ? m : -1; }, i = nr(a), j = nr(b); if (i < 0 || j < 0 || Math.abs(i - j) * STEP > 5200) continue; out.push([k + (i < j ? 'N' : 'S'), (i + j) >> 1]); } return out; };
const tun = {}; const segNo = new Map(), num = id => segNo.get(id) ?? segNo.set(id, segNo.size).get(id);
const hop = {}, seen = new Set(); let tot = 0, hit = 0, n = 0, bad = 0;
// 聯營線兩間公司嘅方向編號可以相反：兩個方向嘅走線都試，用對得最啱嗰條
const path = f => { if (!fs.existsSync(f)) return null; const g = JSON.parse(fs.readFileSync(f, 'utf8')).features?.[0]?.geometry; if (!g) return null; const S = walk((g.type === 'MultiLineString' ? g.coordinates.flat() : g.coordinates).map(xy), STEP); return S.length < 3 ? null : S; };
// 每個站順住條線搵最近嗰點（只可以向前）
function fit(S, st){
  const at = []; let from = 0, lost = 0, sum = 0;
  for (let i = 0; i < st.length; i++) { if (!st[i]) { at.push(from); lost++; continue; } const p = st[i - 1] || st[i], need = Math.hypot(st[i][0] - p[0], st[i][1] - p[1]), lim = Math.min(S.length, from + Math.ceil((need * 4 + 1500) / STEP)); let b = from, bd = Infinity; for (let k = from; k < lim; k++) { const d = Math.hypot(S[k][0] - st[i][0], S[k][1] - st[i][1]) + (k - from) * .02; if (d < bd) { bd = d; b = k; } } if (bd > 150) lost++; sum += Math.min(bd, 500); at.push(b); from = b; }
  return {S, at, lost, sum};
}
for (const r of Object.values(DB.routeList)) for (const co of ['kmb', 'ctb', 'nlb', 'gmb', 'lrtfeeder']) {
  if (!r.gtfsId || !r.co.includes(co) || !r.bound?.[co] || !r.stops[co]) continue;
  const key = `${r.gtfsId}-${co}-${r.bound[co].slice(-1)}/${r.stops[co].length}`; if (seen.has(key)) continue; seen.add(key);
  const st = r.stops[co].map(id => { const l = DB.stopList[id]?.location; return l && xy([l.lng, l.lat]); });
  const best = ['O', 'I'].map(d => path(`${wpDir}/${r.gtfsId}-${d}.json`)).filter(Boolean).map(S => fit(S, st)).sort((x, y) => x.lost - y.lost || x.sum - y.sum)[0]; if (!best) continue;
  const {S, at, lost} = best; if (lost > st.length * .1) { bad++; continue; }
  const hs = []; let any = false;
  for (let i = 0; i < at.length - 1; i++) { const m = new Map(); let last = null; for (let k = at[i]; k < at[i + 1]; k++) { const [x, y, ux, uy] = S[k]; tot++; const id = match(x, y, ux, uy, last); last = id; if (id) { hit++; m.set(id, (m.get(id) || 0) + STEP); } } const a = []; for (const [id, L] of m) if (L >= 40) { a.push(num(id), L); any = true; } hs.push(a); }
  const tn = tunOf(S).map(([c, m]) => [at.findIndex((v, i) => i < at.length - 1 && v <= m && m < at[i + 1]), c]).filter(([h, c]) => h >= 0 && st[h] && st[h + 1] && (st[h + 1][1] > st[h][1]) === c.endsWith('N')); if (tn.length) tun[key] = tn.map(x => x.join(':')).join(',');
  n++; if (any) hop[key] = hs;
}
const med = a => { a.sort((x, y) => x - y); return Math.round(a[a.length >> 1]); };
const first = new Map(), pack = h => h.map(a => a.map((v, i) => i % 2 ? (v / 20).toString(36) : v.toString(36)).join(' ')).join(',');
const out = {tun, made: new Date().toISOString().slice(0, 10), seg: [...segNo.keys()].map(Number), ref: [...segNo.keys()].map(id => med(ref.get(id))), hop: Object.fromEntries(Object.entries(hop).map(([k, h]) => { const v = pack(h); if (first.has(v)) return [k, '=' + first.get(v)]; first.set(v, k); return [k, v]; }))};
fs.mkdirSync('data', {recursive: true}); fs.writeFileSync('data/traffic.json', JSON.stringify(out));
const cnt = {}; for (const v of Object.values(tun)) for (const x of v.split(',')) { const c = x.split(':')[1]; cnt[c] = (cnt[c] || 0) + 1; } console.log('過隧道嘅路線方向', cnt);
console.log(`路線方向 ${n}，有監察路段 ${Object.keys(hop).length}，對唔到站 ${bad}；行車距離覆蓋 ${Math.round(hit / tot * 100)}%；用到 ${segNo.size} 個路段；${Math.round(fs.statSync('data/traffic.json').size / 1024)} KB`);
