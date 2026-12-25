// 港住走 · 地圖（Leaflet + 地政總署底圖）
import {S, L as tx, stopLoc, dist} from './core.js';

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

// preview：細地圖做預覽，手指上下掃係碌頁面；撳一下先開全螢幕可以拖
export async function makeMap(el, center, zoom = 17, opt = {}){
  const L = await mapLib();
  if (el._map) { el._map.remove(); el._map = null; }
  // 一隻手指拖動、兩隻手指縮放（明確開啟，唔靠預設）
  const m = L.map(el, {zoomControl: false, minZoom: 10, maxZoom: 19, maxBounds: [[22.05, 113.75], [22.65, 114.55]], attributionControl: true,
    dragging: !opt.preview, touchZoom: !opt.preview, doubleClickZoom: !opt.preview, scrollWheelZoom: !opt.preview, boxZoom: !opt.preview, keyboard: !opt.preview, inertia: true, bounceAtZoomLimits: false})
    .setView([center.lat, center.lng], zoom);
  m.attributionControl.setPrefix(false);
  const base = L.tileLayer('https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '<a href="https://api.portal.hkmapservice.gov.hk/disclaimer" target="_blank" rel="noopener">© 地政總署</a>'
  }).addTo(m);
  L.tileLayer(`https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/label/hk/${S.set.lang === 'en' ? 'en' : 'tc'}/WGS84/{z}/{x}/{y}.png`, {maxZoom: 19, className: 'lbl'}).addTo(m);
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
