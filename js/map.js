// 港住走 · 地圖（Leaflet + 地政總署底圖）
import {S, L as tx, stopLoc, dist, isDark} from './core.js';
import {labelLayer} from './maplabel.js';

let loading = null;
export function mapLib(){
  if (window.L) return Promise.resolve(window.L);
  if (loading) return loading;
  // App 版（scripts/build-app.sh 打包）用內置嘅 Leaflet，冇網都開到地圖；網頁版用 CDN
  const base = window.HKGO_BUNDLED ? 'vendor/leaflet/' : 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/';
  loading = new Promise((res, rej) => {
    // 等埋 CSS 載入先畫地圖：Leaflet 嘅 CSS 未到，手機一隻手指拖會變咗碌成個頁面
    const css = document.createElement('link');
    const cssReady = new Promise(ok => { css.onload = ok; css.onerror = ok; setTimeout(ok, 4000); });
    css.rel = 'stylesheet'; css.href = base + 'leaflet.min.css';
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = base + 'leaflet.min.js';
    s.onload = () => window.L ? cssReady.then(() => res(window.L)) : rej(new Error('leaflet'));
    s.onerror = () => { loading = null; rej(new Error('leaflet')); };
    document.head.appendChild(s);
  });
  return loading;
}

// ---------- 底圖配色 ----------
// 地政總署底圖每種地物用固定顏色（海 CCEDFF、公園 CEE3C1、大廈 C8CDE1…），喺手機度逐點換做自己嘅配色：
// 海藍、公園同山綠、大路淡黃、街道白、大廈淺灰。下載嘅仍然係官方原圖，冇改過內容。
// 每組 18 個字：原色 + 淺色版 + 深色版；中間色（山影、線條邊）按距離混出嚟
const PAL = `F5F7E8F3F3F022262B F3F5E6F3F3F022262B F4F7E8F3F3F022262B EDF0DFE3F1DA22302B E8ECD8DDEFD322342C E1E6CCCDE9C222392E D8DEBFC2E3B5223F30 D2D9B6B9DEAB224432
  B9BFA0A6CE981D3A2A 9AA0888FBB82193225 CEE3C1C4EBB820402F C4D9ADB4E2A6244A35 E2F7D5D3F2C820402F CCEDFFA5DAF712344D CCECFFA5DAF712344D B3E4FF97D2F30F2D44
  BFE8FF9FD6F511314A A0E8FF97D2F30F2D44 7AD6FC8CCBEE1B4866 91D1EB8CCBEE1B4866 79B5E08CCBEE1B4866 BBD4EEA5DAF712344D C8CDE1E2E3E82F343B DEE3F5EAEBF02B3037
  EBEBEBE8E8EA2D3238 B2B2B2DADBDD383E46 9C9C9CBFC3C8565D67 CCCCCCDCDDDF3A4048 E1E1E1ECECEC353B43 E0E0E0E6E6E6353B43 646464A9ADB36B727C FFFFFFFFFFFF454C56
  FFE1A9FFE9A85F594A FED591FFDF8A6A614B FFB012F4C95D857550 FFBE00FBD0647C6D4A FFD37FFFE08F6A614B BCAE8BE6E6DE2B3035 CCC3A6E8E8E02A2F34 A89A77DDDDD32E3338
  AE2846D93A4EE0505F 9D2133D93A4EE0505F E6B18CF3CDBB5C4438 BDA2B6E3C8D64E3C48 00944F1E9E5A2BAE69 E68C1AEBA23CC98A35`
  .split(/\s+/).map(t => [0, 6, 12].map(i => [0, 2, 4].map(j => parseInt(t.substr(i + j, 2), 16))));
const memo = [new Map(), new Map()];
const recolour = (r, g, b, k) => {
  let W = 0; const o = [0, 0, 0];
  for (const p of PAL) {
    const a = p[0], d = (a[0] - r) ** 2 + (a[1] - g) ** 2 + (a[2] - b) ** 2, c = p[k + 1];
    if (d < 4) return 0xff000000 | c[2] << 16 | c[1] << 8 | c[0];
    const w = 1 / (d * d); W += w; o[0] += c[0] * w; o[1] += c[1] * w; o[2] += c[2] * w;
  }
  return 0xff000000 | o[2] / W << 16 | o[1] / W << 8 | o[0] / W;
};
let tmp = null;
function paint(ctx, img, x, y, k){
  if (!tmp) { const c = document.createElement('canvas'); c.width = c.height = 256; tmp = c.getContext('2d', {willReadFrequently: true}); }
  tmp.drawImage(img, 0, 0, 256, 256);
  let d; try { d = tmp.getImageData(0, 0, 256, 256); } catch { tmp = null; ctx.drawImage(img, x, y, 256, 256); return; }   // 讀唔到就用返官方原色；塊畫布已經鎖死，要換過
  const px = new Uint32Array(d.data.buffer), m = memo[k]; let last = -1, out = 0;
  for (let i = 0; i < px.length; i++) {
    const v = px[i];
    if (v !== last) { last = v; out = m.get(v); if (out === undefined) { if (m.size > 20000) m.clear(); out = recolour(v & 255, v >> 8 & 255, v >> 16 & 255, k); m.set(v, out); } }
    px[i] = out;
  }
  ctx.putImageData(d, x, y);
}
// 高清螢幕：攞大一級嘅圖縮細一半，線條先夠利；慳數據、慢網或者普通螢幕就用返同級
const BASE = 'https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/';
function baseLayer(L, opt){
  const net = navigator.connection, hi = devicePixelRatio >= 1.5 && !net?.saveData && !/2g|3g/.test(net?.effectiveType || '') ? 2 : 1;
  const Base = L.GridLayer.extend({
    createTile(c, done){
      const n = c.z >= 17 ? 1 : hi;      // 放到咁大先有港鐵出口字母，縮細咗就睇唔到
      const el = document.createElement('canvas'), ctx = el.getContext('2d'), k = isDark() ? 1 : 0; el.width = el.height = 256 * n; el._im = [];
      let left = n * n, ok = 0;
      const end = good => { if (good && !ok++) done(null, el); if (!--left && !ok) done(new Error('tile'), el); };
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const im = new Image(), src = `${BASE}${c.z + n - 1}/${c.x * n + i}/${c.y * n + j}.png`; im.crossOrigin = 'anonymous'; el._im.push(im);
        im.onload = () => { paint(ctx, im, i * 256, j * 256, k); end(true); };
        let tries = 0; im.onerror = () => { if (++tries > 2) return end(false); if (tries === 2) im.removeAttribute('crossorigin'); im.src = `${src}?r=${tries}`; };      // 再試一次；仲係唔得就照出官方原色
        im.src = src;
      }
      return el;
    }
  });
  const lay = new Base(opt);
  lay.on('tileunload', e => { for (const im of e.tile._im || []) { im.onload = im.onerror = null; if (!im.complete) im.src = ''; } e.tile.width = e.tile.height = 0; });   // 掃走咗就唔好再下載，亦即刻還返記憶體（iPhone 對畫布有上限）
  return lay;
}
const live = new Set();
// 轉深淺色或者語言就重畫
new MutationObserver(() => live.forEach(b => b._map ? (b._load ? b._update() : b.redraw()) : live.delete(b))).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'lang']});

// preview：細地圖做預覽，手指上下掃係碌頁面；撳一下先開全螢幕可以拖
export async function makeMap(el, center, zoom = 17, opt = {}){
  const L = await mapLib();
  if (el._map) { el._map.remove(); el._map = null; }
  // 一隻手指拖動、兩隻手指縮放（明確開啟，唔靠預設）
  const m = L.map(el, {zoomControl: false, minZoom: 10, maxZoom: 19, maxBounds: [[22.05, 113.75], [22.65, 114.55]], attributionControl: true,
    dragging: !opt.preview, touchZoom: !opt.preview, doubleClickZoom: !opt.preview, scrollWheelZoom: !opt.preview, boxZoom: !opt.preview, keyboard: !opt.preview, inertia: true, bounceAtZoomLimits: false})
    .setView([center.lat, center.lng], zoom);
  m.attributionControl.setPrefix(false);
  const base = baseLayer(L, {maxZoom: 19, attribution: '<a href="https://api.portal.hkmapservice.gov.hk/disclaimer" target="_blank" rel="noopener">© 地政總署</a>'}).addTo(m);
  live.add(base); m.on('unload', () => { live.delete(base); live.delete(names); });
  // 地名：清晰文字版；攞唔到先用返官方圖片版
  if (!m.getPane('names')) { const n = m.createPane('names'); n.style.zIndex = 450; n.style.pointerEvents = 'none'; }
  const names = labelLayer(L, () => { if (!live.has(names)) return; live.delete(names); names.remove(); L.tileLayer(`https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/label/hk/${S.set.lang === 'en' ? 'en' : 'tc'}/WGS84/{z}/{x}/{y}.png`, {maxZoom: 19, className: 'mlab'}).addTo(m); });
  live.add(names); names.addTo(m);
  L.control.zoom({position: 'bottomright'}).addTo(m);
  // 地政總署地圖伺服器間中冇回應：講明係底圖問題，唔好剩返一片灰
  const say = () => { if (el._map !== m || el.querySelector('.map-off')) return; const n = document.createElement('p'); n.className = 'map-off'; n.setAttribute('role', 'status'); n.textContent = tx('底圖暫時載入唔到，路線同車站位置照樣準', 'Map background unavailable. Route and stops are still correct'); el.append(n); };
  const t0 = setTimeout(say, 6000);
  base.on('tileload', () => { clearTimeout(t0); el.querySelector('.map-off')?.remove(); });
  el._map = m;
  setTimeout(() => m.invalidateSize(), 60);
  return m;
}
export const pin = (html, cls = '', size = 28) => window.L.divIcon({className: 'pin ' + cls, html, iconSize: [size, size], iconAnchor: [size / 2, size / 2]});
export const youIcon = () => window.L.divIcon({className: 'you', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9]});

// 真實行車路徑（hkbus 整理嘅政府資料）→ {pts, at}：at[i] 係第 i 個站喺路徑上面嘅位置；攞唔到或者對唔上就 null
export async function roadPath(r, co){
  if (!r.gtfsId || !['kmb', 'ctb', 'nlb', 'gmb', 'lrtfeeder'].includes(co)) return null;
  const dir = String(r.bound[co] || '').slice(-1) === 'I' ? 'I' : 'O';
  try {
    const d = await fetch(`https://hkbus.github.io/route-waypoints/${r.gtfsId}-${dir}.json`).then(x => x.ok ? x.json() : null);
    const g = d?.features?.[0]?.geometry; if (!g) return null;
    const pts = (g.type === 'MultiLineString' ? g.coordinates.flat() : g.coordinates).map(([lng, lat]) => ({lat, lng}));
    // 每個站對返路徑上面最近嗰點，一定要順住去；有站離條線太遠就唔用（方向或者班次唔啱）
    let from = 0; const at = [];
    for (const id of r.stops[co]) {
      const p = stopLoc(id); let b = -1, bd = 160;
      for (let k = from; k < pts.length; k++) { const q = dist(p, pts[k]); if (q < bd) { bd = q; b = k; } else if (b >= 0 && q > bd + 400) break; }
      if (b < 0) return null;
      at.push(b); from = b;
    }
    return {pts, at};
  } catch { return null; }
}
