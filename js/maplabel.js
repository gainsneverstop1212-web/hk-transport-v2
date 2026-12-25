// 港住走 · 地圖地名
// 地政總署嘅地名圖片係低解像，喺手機度又朦又粗。改用佢哋嘅文字版資料（向量圖格），
// 用手機本身嘅字體寫：夠利、分主次、街名跟住條街行、唔會疊住圖釘。攞唔到就由 map.js 用返官方圖片。
import {S, isDark, nm, TEXT_ZOOM} from './core.js';
import {allExits} from './exits.js';

const API = 'https://mapapi.geodata.gov.hk/gs/api/v1.0.0/vt/label/hk/';
const FONT = '"PingFang HK","PingFang TC","Noto Sans HK","Noto Sans TC",-apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif';

/* ---------- 樣式：次序就係優先次序，撞位嘅時候前面嗰個贏 ---------- */
// [圖層名, 級別, 字級, 粗幼, 淺色, 深色, 同其他字隔幾多]
const KIND = [
  [/^GeoCom_Point/, 'mtr', 14, 700, '#b3182d', '#ff8f99', 4],
  [/^SS_Regions/, 'area', 17, 600, '#3b4046', '#e6e8ea', 10],
  [/^SS_PlaceName/, 'area', 15, 600, '#4a4f56', '#dfe2e5', 8],
  [/^Terminal|Transport/, 'bus', 12, 600, '#1f5fae', '#8fc1ff', 5],
  [/^Islands/, 'isle', 13, 600, '#4a4f56', '#d3d7db', 6],
  [/^StreetCentreLines_(Highway|Road)/, 'road', 12.5, 500, '#5b5441', '#d9cfb4', 5],
  [/^(Bay|Reservoir|RiverLabels)/, 'sea', 12.5, 500, '#2f7fb0', '#86c4ea', 8],
  [/^AFCD/, 'park', 12.5, 500, '#2f7d3b', '#8fd19b', 8],
  [/^(SiteDisplay|Static_Building|SiteName|1823_Static_Site)/, 'site', 12, 500, '#4d535b', '#c3c8ce', 9],
  [/^(Hills|CAPE)/, 'hill', 12, 500, '#6d7a55', '#a9bb90', 8],
  [/^StreetCentreLines/, 'road', 11.5, 500, '#6a6558', '#bdb59e', 5],
  [/^(1823_|BuildingLabels|SubSite)/, 'bldg', 11.5, 500, '#666c74', '#a9afb6', 8],
  [/^BuildingHouseNo/, 'no', 10.5, 400, '#8a8f96', '#858b92', 5]
];
const PARK = /公園|花園$|遊樂場|休憩|球場|運動場|郊野|泳灘|緩跑|\bPark\b|Playground|Garden$|Recreation|Sports|Beach|Sitting-out/i, ESTATE = /[苑邨村]|大廈|Court|Estate|Mansion/i;
const kindOf = n => { const i = KIND.findIndex(k => k[0].test(n)); return i < 0 || /EnglishName/.test(n) ? null : i; };

/* ---------- 讀向量圖格（Mapbox Vector Tile）：淨係要名同位置 ---------- */
function* fields(b, i = 0, end = b.length){
  const v = () => { let r = 0, m = 1, c; do { c = b[i++]; r += (c & 127) * m; m *= 128; } while (c > 127); return r; };
  while (i < end) { const k = v(), w = k % 8, f = (k - w) / 8; if (w === 0) yield [f, v()]; else if (w === 2) { const n = v(); yield [f, b.subarray(i, i + n)]; i += n; } else i += w === 1 ? 8 : 4; }
}
const ints = b => { const o = []; for (let i = 0; i < b.length;) { let r = 0, m = 1, c; do { c = b[i++]; r += (c & 127) * m; m *= 128; } while (c > 127); o.push(r); } return o; };
const zz = n => n % 2 ? -(n + 1) / 2 : n / 2;
const utf = new TextDecoder();
function shape(g, X, Y, k){
  const out = []; let x = 0, y = 0, cur = null;
  for (let i = 0; i < g.length;) { const c = g[i] & 7, n = g[i++] >> 3; if (c === 7) continue; for (let j = 0; j < n; j++) { x += zz(g[i++]); y += zz(g[i++]); if (c === 1) out.push(cur = []); cur?.push([X + x * k, Y + y * k]); } }
  return out;
}
function parse(buf, tx, ty, tz, want){
  const res = [], n = 2 ** tz;
  for (const [f, lay] of fields(new Uint8Array(buf))) {
    if (f !== 3) continue;
    let name = '', ext = 4096; const keys = [], vals = [], feats = [];
    for (const [g, x] of fields(lay)) {
      if (g === 1) name = utf.decode(x); else if (g === 5) ext = x; else if (g === 2) feats.push(x); else if (g === 3) keys.push(utf.decode(x));
      else if (g === 4) { let s = null; for (const [h, y] of fields(x)) if (h === 1) s = utf.decode(y); vals.push(s); }
    }
    const w = want.get(name); if (!w) continue;
    for (const x of feats) {
      let tags = [], geo = null, type = 0; for (const [g, y] of fields(x)) { if (g === 2) tags = ints(y); else if (g === 3) type = y; else if (g === 4) geo = y; }
      let t = ''; for (let i = 0; i < tags.length; i += 2) if (keys[tags[i]] === '_name') t = vals[tags[i + 1]] || '';
      t = t.trim(); if (!t || !geo || type > 2) continue;
      for (const pts of shape(ints(geo), tx / n, ty / n, 1 / ext / n)) if (pts.length) res.push({t: calm(t, /^StreetCentre/.test(name)), k: w.k, z0: w.z0, z1: w.z1, line: type === 2, pts});
    }
  }
  return res;
}

// 官方英文街名全部大楷，改做正常大細楷；非街名嘅短字（IFC、MTR）照舊
const calm = (t, road) => /[a-z]/.test(t) || !/[A-Z]{3}/.test(t) || !(road || / /.test(t)) ? t : t.replace(/[A-Z][A-Z']*/g, w => !road && w.length < 4 ? w : w[0] + w.slice(1).toLowerCase());
// 港鐵站名：官方要放到好大先有，遠啲淨係得個圖示；用 app 自己嘅站補返
const world = (lat, lng) => [(lng + 180) / 360, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2];
let exits = [];
const exitPts = () => exits.length ? exits : exits = allExits().map(e => world(e[1], e[2]));
let rail = null, railDB = null, railLang = '';
function stations(){
  if (rail && railDB === S.DB && railLang === S.set.lang) return rail;
  const ids = new Set(), out = []; if (!S.DB) return out;
  for (const r of Object.values(S.DB.routeList)) for (const i of r.stops.mtr || []) ids.add(i);
  for (const i of ids) { const s = S.DB.stopList[i]; if (!s) continue; const {lat, lng} = s.location, t = nm(s.name); out.push({t: S.set.lang === 'en' ? t : t + '站', k: 0, z0: 14, z1: 16, own: true, pts: [world(lat, lng)]}); }
  railDB = S.DB; railLang = S.set.lang; return rail = out;
}

/* ---------- 下載 ---------- */
const styles = {}, tiles = new Map();
// 邊個圖層喺邊一級用，跟官方樣式檔（約 5 KB），佢哋改版都跟得上
const loadStyle = lang => styles[lang] ||= fetch(`${API}${lang}/WGS84/resources/styles/root.json`).then(r => { if (!r.ok) throw new Error('style'); return r.json(); }).then(s => {
  const m = new Map();
  for (const l of s.layers) { if (!l.layout?.['text-field']) continue; const k = kindOf(l['source-layer']); if (k != null) m.set(l['source-layer'], {k, z0: Math.floor(l.minzoom ?? 0), z1: l.maxzoom ?? 99}); }
  if (!m.size) throw new Error('style'); return m;
}).catch(e => { delete styles[lang]; throw e; });
function loadTile(lang, z, x, y){
  const id = `${lang}/${z}/${x}/${y}`; let t = tiles.get(id);
  if (t) { tiles.delete(id); tiles.set(id, t); return t; }
  t = {list: null, bad: false};
  t.p = loadStyle(lang).then(async want => {
    // 郊外同海面未必有最細嗰級：攞上一級（入面已經包埋下面幾級嘅字）
    for (let a = z, b = x, c = y; a >= 8; a--, b >>= 1, c >>= 1) {
      const r = await fetch(`${API}${lang}/WGS84/tile/${a}/${c}/${b}.pbf`);
      if (r.status === 200) { const buf = await r.arrayBuffer(); if (buf.byteLength) { t.list = parse(buf, b, c, a, want); return; } }
      else if (r.status !== 204 && r.status !== 404) throw new Error('tile');
    }
    t.list = [];
  }).catch(() => { t.bad = true; tiles.delete(id); });
  tiles.set(id, t); if (tiles.size > 48) tiles.delete(tiles.keys().next().value);
  return t;
}

/* ---------- 排位同落筆 ---------- */
const mctx = document.createElement('canvas').getContext('2d'), wid = new Map();
const width = (t, font) => { const k = font + t; let w = wid.get(k); if (w === undefined) { if (wid.size > 6000) wid.clear(); mctx.font = font; w = mctx.measureText(t).width; wid.set(k, w); } return w; };
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
// 長名拆做兩行，好似 Google Maps 咁窄窄地企
function wrap(t){
  t = t.replace(/\s*\n\s*/g, CJK.test(t) ? '' : ' ');
  if (CJK.test(t)) { if (t.length <= 8) return [t]; const cut = t.search(/[（(]/), h = cut > 1 && cut < t.length - 2 ? cut : Math.ceil(t.length / 2); return [t.slice(0, h), t.slice(h)]; }
  if (t.length <= 16) return [t];
  const w = t.split(' '), o = ['']; const max = Math.max(14, Math.ceil(t.length / 3)); for (const x of w) { const l = o[o.length - 1]; if (l && (l + ' ' + x).length > max && o.length < 3) o.push(x); else o[o.length - 1] = l ? l + ' ' + x : x; } return o;
}
// 已經用咗嘅位：分格仔存，撞唔撞好快知
class Taken {
  constructor(){ this.g = new Map(); }
  *cells(b){ for (let i = Math.floor(b[0] / 64); i <= b[2] / 64; i++) for (let j = Math.floor(b[1] / 64); j <= b[3] / 64; j++) yield i * 4096 + j; }
  hit(b){ for (const c of this.cells(b)) for (const a of this.g.get(c) || []) if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) return true; return false; }
  add(b){ for (const c of this.cells(b)) { const l = this.g.get(c); l ? l.push(b) : this.g.set(c, [b]); } }
}
// 街名：逐個字沿住條街排；打直嘅街中文字企直由上至下讀，英文就跟住條街斜
function alongLine(pts, t, font, size, clip){
  const seg = [0]; for (let i = 1; i < pts.length; i++) seg.push(seg[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = seg[seg.length - 1], cjk = CJK.test(t), gap = cjk ? size * .16 : 0, ch = [...t], ws = ch.map(c => width(c, font) + gap), len = ws.reduce((a, b) => a + b, 0) - gap;
  if (total < len + 6) return [];
  const at = d => { let i = 1; while (i < seg.length - 1 && seg[i] < d) i++; const q = (d - seg[i - 1]) / (seg[i] - seg[i - 1] || 1), a = pts[i - 1], b = pts[i]; return [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q]; };
  const outs = [], n = Math.max(1, Math.floor(total / 420));
  for (let k = 0; k < n; k++) {
    let s = total * (k + .5) / n - len / 2; const A = at(s), B = at(s + len), mid = at(s + len / 2);
    if (mid[0] < clip[0] || mid[0] > clip[2] || mid[1] < clip[1] || mid[1] > clip[3]) continue;
    if (Math.hypot(B[0] - A[0], B[1] - A[1]) < len * .93) continue;                 // 彎得太犀利就唔寫
    const dx = B[0] - A[0], dy = B[1] - A[1], steep = cjk && Math.abs(dy) > Math.abs(dx) * 1.15, rev = steep ? dy < 0 : dx < 0;
    const g = []; let d = 0, ok = true, last = null;
    for (let i = 0; i < ch.length; i++) {
      const w = ws[i] - gap, c = d + w / 2, p = at(rev ? s + len - c : s + c), q0 = at(rev ? s + len - c + size * .6 : s + c - size * .6), q1 = at(rev ? s + len - c - size * .6 : s + c + size * .6);
      let a = Math.atan2(q1[1] - q0[1], q1[0] - q0[0]); if (steep) a -= Math.PI / 2;
      if (last != null && Math.abs(Math.atan2(Math.sin(a - last), Math.cos(a - last))) > .5) { ok = false; break; }
      last = a; g.push([ch[i], p[0], p[1], a]); d += ws[i];
    }
    if (ok) outs.push(g);
  }
  return outs;
}

export function labelLayer(L, onFail){
  const Lay = L.Renderer.extend({
    options: {padding: .2, pane: 'names'},
    _initContainer(){ this._container = L.DomUtil.create('canvas', 'map-names'); this._container.setAttribute('aria-hidden', 'true'); this._ctx = this._container.getContext('2d'); this._keep = new Set(); },
    _destroyContainer(){ clearTimeout(this._t); this._container.width = this._container.height = 0; this._container.remove(); delete this._container; delete this._ctx; },
    onAdd(m){ L.Renderer.prototype.onAdd.call(this, m); m.on('layeradd layerremove names', this._later, this); },
    onRemove(m){ m.off('layeradd layerremove names', this._later, this); L.Renderer.prototype.onRemove.call(this, m); },
    // 圖釘加咗或者搬咗，等佢哋擺好先一次過再排
    _later(e){ if (e.type !== 'names' && !(e.layer instanceof L.Marker || e.layer instanceof L.Polyline)) return; clearTimeout(this._t); this._t = setTimeout(() => this.redraw(), 120); },
    _onZoomEnd(){},
    _update(){ if (this._map._animatingZoom && this._bounds) return; L.Renderer.prototype._update.call(this); this._load(); this.redraw(); },
    _load(){
      const m = this._map, z = m.getZoom(), tz = Math.max(8, Math.min(15, z - 1)), lang = S.set.lang === 'en' ? 'en' : 'tc', o = m.getPixelOrigin(), k = 256 * 2 ** z / 2 ** tz, v = m.getSize(), a = m.containerPointToLayerPoint([0, 0]), b = {min: a, max: a.add(v)};      // 淨係攞畫面見到嗰幾格，慳數據
      const x0 = Math.floor((o.x + b.min.x) / k), x1 = Math.floor((o.x + b.max.x) / k), y0 = Math.floor((o.y + b.min.y) / k), y1 = Math.floor((o.y + b.max.y) / k), use = [];
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const t = loadTile(lang, tz, x, y); use.push(t); if (!t.list) t.p.then(() => { if (!this._map) return; if (t.bad) { if (this._use.every(u => u.bad)) onFail(); } else if (this._use.includes(t)) this.redraw(); }); }
      this._use = use;
    },
    // 地名點錯都好，唔可以連累路線同圖釘
    redraw(){ try { return this._draw(); } catch { setTimeout(() => this._map && onFail()); return this; } },
    _draw(){
      const m = this._map, cv = this._container, b = this._bounds; if (!m || !cv || !b) return this;
      const dpr = Math.min(3, devicePixelRatio || 1), size = b.getSize(), W = size.x, H = size.y; L.DomUtil.setPosition(cv, b.min);
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px'; }
      const c = this._ctx; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H); c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
      const z = m.getZoom(), o = m.getPixelOrigin(), wz = 256 * 2 ** z, ox = o.x + b.min.x, oy = o.y + b.min.y, dark = isDark(), big = TEXT_ZOOM[S.set.text] || 1, sz = z - 1, taken = new Taken(), route = new Taken(), clip = [-20, -20, W + 20, H + 20];
      // 圖釘先霸位
      m.eachLayer(l => { if (!(l instanceof L.Marker) || !l._icon) return; const p = m.latLngToLayerPoint(l.getLatLng()), r = Math.max(5, (l.options.icon.options.iconSize?.[0] || 12) / 2) + 3; taken.add([p.x - b.min.x - r, p.y - b.min.y - r, p.x - b.min.x + r, p.y - b.min.y + r]); });
      const all = [], px = p => [p[0] * wz - ox, p[1] * wz - oy];
      for (const t of [{list: stations()}, ...this._use || []]) for (const f of t.list || []) {
        if (sz < f.z0 || (sz >= f.z1 && f.z1 > f.z0) || (f.z1 === f.z0 && sz > f.z0)) continue;
        const pts = f.pts.map(px); if (!f.line && (pts[0][0] < clip[0] || pts[0][0] > clip[2] || pts[0][1] < clip[1] || pts[0][1] > clip[3])) continue;
        if (f.own) taken.add([pts[0][0] - 6, pts[0][1] - 6, pts[0][0] + 6, pts[0][1] + 6]);
        all.push({f, pts, key: f.t + '|' + f.pts[0][0].toFixed(7)});
      }
      const hold = ln => { let a = null; for (const q of ln) { const p = m.latLngToLayerPoint(q), b1 = [p.x - b.min.x, p.y - b.min.y]; if (a) { const d = Math.hypot(b1[0] - a[0], b1[1] - a[1]), n = Math.min(400, Math.ceil(d / 7)); for (let i = 0; i <= n; i++) { const x = a[0] + (b1[0] - a[0]) * i / (n || 1), y = a[1] + (b1[1] - a[1]) * i / (n || 1); if (x > 0 && x < W && y > 0 && y < H) { const q4 = [x - 4, y - 4, x + 4, y + 4]; taken.add(q4); route.add(q4); } } } a = b1; } };
      // 上次有寫嘅優先留低，拖動嗰陣啲字唔會跳嚟跳去；其餘短名先
      all.sort((a, d) => a.f.k - d.f.k || this._keep.has(d.key) - this._keep.has(a.key) || a.f.t.length - d.f.t.length || (a.key < d.key ? -1 : 1));
      const seen = new Map(), near = (t, x, y, r) => { const l = seen.get(t); if (l?.some(p => Math.hypot(p[0] - x, p[1] - y) < r)) return true; l ? l.push([x, y]) : seen.set(t, [[x, y]]); return false; };
      const keep = new Set(), out = []; let guard = true;
      for (const {f, pts, key} of all) {
        // 站名排好先，之後其他字要避開港鐵出口圖示
        if (guard && f.k > 0) {
          guard = false;
          // 行程路線唔可以俾字遮斷
          m.eachLayer(l => { if (!(l instanceof L.Polyline) || l.options.weight < 5) return; const g = l.getLatLngs(); (g[0]?.lat == null ? g : [g]).forEach(hold); });
          if (z >= 16) { const e = z >= 17 ? 10 : 5; for (const q of exitPts()) { const [x, y] = px(q); if (x > 0 && x < W && y > 0 && y < H) taken.add([x - e, y - e, x + e, y + e]); } }
        }
        const [, kind, s0, wt, cl, cd, gap] = KIND[f.k], s = (f.own ? 12.5 : s0) * big, font = `${wt} ${s}px ${FONT}`; let col = dark ? cd : cl;
        if (f.line) {
          const sea = kind === 'sea';
          for (const g of alongLine(pts, f.t.replace(/\s*\n\s*/g, ' '), font, s, clip)) {
            // 條街正正係行程路線就企喺隔籬；俾其他字擋住就唔寫，移咗位會令人認錯街
            const h = s / 2 + 1, e = g[g.length - 1], dl = Math.hypot(e[1] - g[0][1], e[2] - g[0][2]) || 1, nx = -(e[2] - g[0][2]) / dl, ny = (e[1] - g[0][1]) / dl; const onRoute = g.some(q => route.hit([q[1] - h, q[2] - h, q[1] + h, q[2] + h])); let box = null;
            for (const off of [0, h + 9, -h - 9]) { if (off && !onRoute) break; const t = g.map(q => [q[1] + nx * off - h, q[2] + ny * off - h, q[1] + nx * off + h, q[2] + ny * off + h]), gp = off ? 1 : gap; if (t.some(q => taken.hit([q[0] - gp, q[1] - gp, q[2] + gp, q[3] + gp]))) continue; box = t; if (off) g.forEach(q => { q[1] += nx * off; q[2] += ny * off; }); break; }
            if (!box) continue;
            const mid = g[g.length >> 1]; if (near(f.t, mid[1], mid[2], sea ? 300 : 240)) continue;
            box.forEach(q => taken.add(q)); out.push({font, col, g, s}); keep.add(key);
          }
          continue;
        }
        if (kind === 'no' && z < 19) continue;
        if (kind === 'site' && PARK.test(f.t) && !ESTATE.test(f.t)) col = dark ? '#8fd19b' : '#2f7d3b';
        const ls = wrap(f.t), lh = s * 1.22, w = Math.max(...ls.map(l => width(l, font))) / 2, h = ls.length * lh / 2, [x, y] = pts[0];
        // 車站同總站好重要：中間俾圖釘霸咗就試下面、上面、右邊
        const tries = f.own ? [[0, h + 9], [0, -h - 9], [w + 12, 0], [-w - 12, 0]] : f.k < 4 ? [[0, 0], [0, h + 19], [0, -h - 19], [w + 19, 0], [-w - 19, 0]] : [[0, 0]];
        for (const [dx, dy] of tries) {
          const bx = [x + dx - w, y + dy - h, x + dx + w, y + dy + h]; if (taken.hit([bx[0] - gap, bx[1] - gap / 2, bx[2] + gap, bx[3] + gap / 2])) continue;
          if (near(f.t, x, y, kind === 'no' ? 20 : 130)) break;
          taken.add(bx); out.push({font, col, ls, x: x + dx, y: y + dy, lh, s}); keep.add(key); break;
        }
      }
      this._keep = keep;
      // 先畫晒白邊再畫字，隔籬個字嘅白邊就唔會食咗個字
      const halo = dark ? 'rgba(24,28,33,.92)' : 'rgba(255,255,255,.94)';
      for (const pass of [0, 1]) for (const q of out) {
        c.font = q.font; if (pass) c.fillStyle = q.col; else { c.strokeStyle = halo; c.lineWidth = Math.max(2.6, q.s * .25); }
        const put = (t, x, y) => pass ? c.fillText(t, x, y) : c.strokeText(t, x, y);
        if (q.ls) q.ls.forEach((l, i) => put(l, q.x, q.y + (i - (q.ls.length - 1) / 2) * q.lh));
        else for (const [t, x, y, a] of q.g) { c.save(); c.translate(x, y); c.rotate(a); put(t, 0, 0); c.restore(); }
      }
      this._count = out.length; return this;
    }
  });
  return new Lay();
}
