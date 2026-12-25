// 港住走 · 共用工具、數據載入、索引
import {mtrFare, lrtFare, joyFare} from './fares.js';
export const DATA_URL = 'https://data.hkbus.app/routeFareList.min.json';
export const HK = {s: 22.13, n: 22.58, w: 113.82, e: 114.45};
export const FERRY = new Set(['sunferry', 'fortuneferry', 'hkkf']);

export const $ = id => document.getElementById(id);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// 目的地名：括號部分唔好拆開兩行（例如「中環(交易廣場)」唔會剩低「場)」喺第二行）
// 只限短括號（6 個字以內）；長嘅照常換行，免得撐爆格仔
export const destHtml = s => esc(s).replace(/([(（][^()（）]{1,6}[)）])$/, '<span class="nw">$1</span>');
// App 版本：每次發佈都要同 sw.js 嘅 'hkgo-shell-vNN' 一齊加 1（舊版手機靠呢個數字發現有新版）
export const APP_VER = 63;

// 本機儲存；有登入帳戶嘅話，onChange 會通知 account.js 同步去雲端
export const store = {
  onChange: null,
  get(k, d){ try { const v = localStorage.getItem('hkgo:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v, quiet){ try { localStorage.setItem('hkgo:' + k, JSON.stringify(v)); } catch {} if (!quiet) store.onChange?.(k); },
  del(k, quiet){ try { localStorage.removeItem('hkgo:' + k); } catch {} if (!quiet) store.onChange?.(k); }
};

/* ---------- 全域狀態 ---------- */
export const S = {
  DB: null, IDX: new Map(), GRID: new Map(), NUMS: new Map(),
  here: null,
  set: Object.assign({lang: 'zh', walk: 75, radius: 'auto', data: 'auto', awake: 'auto', text: 'normal', learn: 'on', door: 3, doorMode: 'auto', fareType: 'adult', theme: 'auto'}, store.get('settings', {})),
  online: true, lastOk: 0, skew: store.get('skew', 0), wx: null
};
// 用伺服器時間校正手機時鐘（手機時間唔準都唔會倒數錯）；上次校正值會記低，開 app 第一秒已經準
export const now = () => Date.now() + S.skew;
// own：本站伺服器嘅時間，可靠。到站資料嘅時間可能係幾分鐘前嘅快取（試過慢咗 7 分鐘），
// 舊快取只會令時間「慢咗」，所以只取十分鐘內最快嗰個；攞到本站時間之後就唔再用到站資料校鐘
let clkOwn = false, clkBest = -Infinity, clkAt = 0;
export function syncClock(iso, rtt = 0, own = false){
  const t = typeof iso === 'number' ? iso : Date.parse(iso); if (isNaN(t)) return;
  const sk = t + rtt / 2 - Date.now();
  if (own) clkOwn = true;
  else {
    if (clkOwn) return;
    if (Math.abs(Date.now() - clkAt) > 600000) clkBest = -Infinity;
    if (sk <= clkBest) return;
    clkBest = sk; clkAt = Date.now();
  }
  const v = Math.abs(sk) > 30000 ? Math.round(sk) : 0;
  if (v !== S.skew) { S.skew = v; store.set('skew', v); }
}
// 開機即刻用本站伺服器嘅 Date 標頭校一次（唔使等第一個到站資料）
export async function syncClockNow(again){
  try {
    const t0 = Date.now(), r = await fetch('./manifest.json?c=' + t0, {method: 'HEAD', cache: 'no-store'}), d = r.headers.get('date'), age = +r.headers.get('age') || 0;
    const rtt = Date.now() - t0;
    // 發咗請求之後部機瞓咗／app 俾系統凍結：回覆係舊嘅，校落去個鐘會錯十幾分鐘。唔信，再校一次
    if (rtt < 0 || rtt > 8000) { if (!again) return syncClockNow(true); return; }
    if (r.ok && d) syncClock(Date.parse(d) + age * 1000 + 500, rtt, true);
  } catch {}
}
export const saveSettings = () => store.set('settings', S.set);
// 大字模式：成個介面按比例放大（長者、視力弱嘅用家）
export const TEXT_ZOOM = {normal: 1, large: 1.12, xl: 1.25};
export const applyTextSize = () => { document.documentElement.style.setProperty('--zoom', TEXT_ZOOM[S.set.text] || 1); document.body.classList.toggle('bigtext', S.set.text !== 'normal'); };

/* ---------- 深色／淺色 ---------- */
// auto = 跟手機設定；index.html 頂部有一段一樣嘅判斷，畫面未畫之前已經定好
const darkMq = matchMedia('(prefers-color-scheme:dark)');
export const isDark = () => S.set.theme === 'dark' || (S.set.theme !== 'light' && darkMq.matches);
export function applyTheme(){
  const d = isDark();
  document.documentElement.dataset.theme = d ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', d ? '#0a0a0b' : '#f4f4f2');
}
darkMq.addEventListener?.('change', applyTheme);

/* ---------- 語言 ---------- */
export const L = (zh, en) => S.set.lang === 'en' ? en : zh;
const title = s => /[a-z]/.test(s) ? s : s.toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase()).replace(/\bMtr\b/g, 'MTR').replace(/\(([a-z])/g, (m, c) => '(' + c.toUpperCase());
export const nm = o => { if (!o) return ''; if (S.set.lang === 'en') return o.en ? title(o.en) : (o.zh || ''); return o.zh || o.en || ''; };

export const CO = {
  kmb: ['九巴', 'KMB', '#e4002b'], ctb: ['城巴', 'Citybus', '#ffd400'], nlb: ['嶼巴', 'NLB', '#38b6c9'],
  gmb: ['專線小巴', 'Minibus', '#00a651'], lrtfeeder: ['港鐵巴士', 'MTR Bus', '#f0812d'], mtr: ['港鐵', 'MTR', '#e2231a'],
  lightRail: ['輕鐵', 'Light Rail', '#d3a809'], tram: ['電車', 'Tram', '#0b8f5a'], sunferry: ['新渡輪', 'Sun Ferry', '#4aa3df'],
  fortuneferry: ['富裕小輪', 'Fortune Ferry', '#4aa3df'], hkkf: ['港九小輪', 'HKKF', '#4aa3df']
};
export const coName = co => CO[co] ? L(CO[co][0], CO[co][1]) : co;
export const coColor = co => CO[co]?.[2] || '#888';
export const LINES = {
  AEL: ['機場快綫', 'Airport Express', '#00888a'], TCL: ['東涌綫', 'Tung Chung Line', '#f7943e'],
  TML: ['屯馬綫', 'Tuen Ma Line', '#923011'], TKL: ['將軍澳綫', 'Tseung Kwan O Line', '#7d499d'],
  EAL: ['東鐵綫', 'East Rail Line', '#53b7e8'], SIL: ['南港島綫', 'South Island Line', '#bac429'],
  TWL: ['荃灣綫', 'Tsuen Wan Line', '#e2231a'], ISL: ['港島綫', 'Island Line', '#0071ce'],
  KTL: ['觀塘綫', 'Kwun Tong Line', '#00ab4e'], DRL: ['迪士尼綫', 'Disneyland Resort Line', '#f173ac']
};
export const lineName = c => LINES[c] ? L(LINES[c][0], LINES[c][1]) : c;
export const lineShort = c => LINES[c] ? (S.set.lang === 'en' ? c : LINES[c][0].replace(/綫$/, '')) : c;
export const lineColor = c => LINES[c]?.[2] || '#e2231a';
export const darkText = c => c === 'SIL' || c === 'EAL';
// 輕鐵路線顏色（跟站牌顏色）
const LRT_C = {'505': '#e4002b', '507': '#00a650', '610': '#8a4b1f', '614': '#00a3e0', '614P': '#f28fb0', '615': '#ffd200', '615P': '#1d3c8f',
  '705': '#86c440', '706': '#a77bca', '751': '#f39200', '751P': '#c66a00', '761P': '#6c2c91',
  '506P': '#d6457f', '507P': '#4fbf7a', '610P': '#b5773f', '720': '#1fa59a', 'SPR': '#7a7a7a'};
export const lrtColor = r => LRT_C[String(r).replace('*', '')] || '#d3a809';
const LRT_DARK = new Set(['615', '705', '614P', '614']);
export const lrtTiles = r => { const n = String(r).replace('*', ''); return `<div class="rt ln lr${LRT_DARK.has(n) ? ' dark' : ''}${n.length >= 4 ? ' s4' : ''}" style="--c:${lrtColor(n)}" role="img" aria-label="${esc(L('輕鐵 ', 'Light Rail ') + n)}">${[...n].map(x => `<span class="f">${esc(x)}</span>`).join('')}</div>`; };
export const coTag = co => `<span class="co"><i style="--c:${coColor(co)}"></i>${esc(coName(co))}</span>`;

/* ---------- 時間 ---------- */
export const mins = t => Math.floor((t - now()) / 60000);
export const hhmm = t => new Date(t).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Hong_Kong'});
export const hms = t => new Date(t).toLocaleTimeString('en-GB', {hour12: false, timeZone: 'Asia/Hong_Kong'});
export const T = s => { if (!s) return null; const v = Date.parse(/T/.test(s) ? s : String(s).replace(/\//g, '-').replace(' ', 'T') + '+08:00'); return isNaN(v) ? null : v; };
export const hkMidnight = () => Math.floor((now() + 288e5) / 864e5) * 864e5 - 288e5;

/* ---------- 翻牌字粒 ---------- */
const prevFlap = new Map();
export function flaps(text, key, cls = ''){
  const s = String(text);
  const changed = key && prevFlap.has(key) && prevFlap.get(key) !== s;
  if (key) prevFlap.set(key, s);
  return [...s].map(c => c === ':' ? '<span class="sep">:</span>' : `<span class="f${cls ? ' ' + cls : ''}${changed ? ' flip' : ''}">${esc(c)}</span>`).join('');
}
// 真．翻牌鐘：上下兩半分開郁，只用喺最重要嘅時間（首頁同出門倒數）
// 直接改現有嘅牌，淨係變咗嗰個位先會翻
const flHalf = (c, cls) => `<b class="${cls}"><i>${esc(c)}</i></b>`;
const flStill = c => flHalf(c, 't') + flHalf(c, 'b');
export function setFlaps(el, text){
  if (!el || el.dataset.t === String(text)) return;
  const s = [...String(text)], old = [...(el.dataset.t || '')], still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  el.dataset.t = text; el.classList.toggle('long', s.length > 5);
  if (old.length !== s.length || s.some((c, i) => (c === ':') !== (old[i] === ':'))) {
    el.innerHTML = s.map(c => c === ':' ? '<span class="colon"></span>' : `<span class="fl">${flStill(c)}</span>`).join('');
    return;
  }
  s.forEach((c, i) => {
    if (c === old[i]) return;
    const f = el.children[i];
    if (still || document.hidden) { f.innerHTML = flStill(c); return; }
    f.innerHTML = flHalf(c, 't') + flHalf(old[i], 'b') + flHalf(old[i], 't mt') + flHalf(c, 'b mb');
    f.lastChild.addEventListener('animationend', () => { if (f.isConnected && el.dataset.t[i] === c) f.innerHTML = flStill(c); }, {once: true});
  });
}
// 字粒逐個字分開顯示，讀屏要當一個整體讀（「102」而唔係「一、零、二」）
export const routeTiles = (route, key) => { const n = [...String(route)].length; return `<div class="rt${n >= 5 ? ' s5' : n === 4 ? ' s4' : ''}" role="img" aria-label="${esc(route)}">${flaps(route, key)}</div>`; };
// 路線字粒：港鐵用綫名、渡輪用「渡輪」，其他用路線號碼
export const tilesFor = (r, key) => !r ? routeTiles('?') : r.co[0] === 'mtr' ? lineTiles(r.route) : r.co[0] === 'lightRail' ? lrtTiles(r.route) : FERRY.has(r.co[0]) ? routeTiles(L('渡輪', 'BOAT'), key) : r.co[0] === 'tram' ? routeTiles(L('電車', 'TRAM'), key) : routeTiles(r.route, key);
export const routeLabel = r => !r ? '' : r.co[0] === 'mtr' ? lineName(r.route) : r.co[0] === 'lightRail' ? L('輕鐵 ', 'LR ') + r.route.replace('*', '') : FERRY.has(r.co[0]) || r.co[0] === 'tram' ? coName(r.co[0]) : r.route;
export const lineTiles = c => `<div class="rt ln${darkText(c) ? ' dark' : ''}" style="--c:${lineColor(c)}" role="img" aria-label="${esc(lineName(c))}">${[...lineShort(c)].slice(0, 3).map(x => `<span class="f">${esc(x)}</span>`).join('')}</div>`;

/* ---------- 數據載入 ---------- */
// 伺服器間中會「接通咗但冇嘢傳過嚟」：15 秒冇動靜就斷開再試，唔會一直停喺載入畫面
async function download(cache, onProgress, parse = true){
  for (let i = 0; ; i++) {
    const ctl = new AbortController(); let to = 0;
    const beat = () => { clearTimeout(to); to = setTimeout(() => ctl.abort(), 15000); };
    beat();
    try { return await downloadOnce(cache, onProgress, parse, ctl.signal, beat); }
    catch (e) { if (i >= 2 || !navigator.onLine) throw e; await new Promise(r => setTimeout(r, 800)); }
    finally { clearTimeout(to); }
  }
}
async function downloadOnce(cache, onProgress, parse, signal, beat){
  const res = await fetch(DATA_URL, {cache: 'no-store', signal}); beat();
  const meta = {lm: res.headers.get('last-modified'), len: res.headers.get('content-length')};
  if (!res.ok) throw new Error('HTTP ' + res.status);
  let text;
  if (res.body && res.body.getReader) {
    const reader = res.body.getReader(), chunks = []; let got = 0;
    for (;;) { const {done, value} = await reader.read(); if (done) break; beat(); chunks.push(value); got += value.length; onProgress?.(got); }
    text = await new Blob(chunks).text();
  } else text = await res.text();
  // 背景更新唔使即刻解析成個 8 MB JSON（舊手機會卡一卡）：只做基本檢查就存入快取，下次開 app 先用
  const j = parse ? JSON.parse(text) : null;
  if (!parse && !(text.length > 1e6 && text.trimStart()[0] === '{' && text.trimEnd().endsWith('}'))) throw new Error('bad data');
  if (cache) { try { await cache.put(DATA_URL, new Response(text, {headers: {'Content-Type': 'application/json'}})); store.set('dbTime', Date.now()); store.set('dbMeta', meta); } catch {} }
  return j;
}
// 電車唔喺 hkbus 份資料入面：用運輸署開放數據另外整（tools/tram），開 app 時合併
export async function addTram(db){
  try { const t = await fetch('data/tram.json').then(r => r.json()); Object.assign(db.routeList, t.routeList); Object.assign(db.stopList, t.stopList); } catch {}
}
// 「搭邊架」用：電車冇編號，同一個站有幾條線，要連埋終點先分到
export const rideName = r => routeLabel(r) + (r?.co[0] === 'tram' ? L(`（往${nm(r.dest)}）`, ` to ${nm(r.dest)}`) : '');
// 用緊流動數據？（只有 Android Chrome 答到；iPhone 一律當唔知）
export const onCellular = () => { const c = navigator.connection; return !!c && (c.type === 'cellular' || c.saveData === true); };
// 背景更新：先用 HEAD 睇伺服器份資料有冇改過，有改先下載成 8 MB
export async function refreshDb(force){
  if (!force) {
    if (S.set.data === 'manual') return 'skip';
    // iPhone 冇 navigator.connection，分唔到 Wi-Fi／流動數據：揀咗「只限 Wi-Fi」就唔好自動下載 8 MB，等用家自己撳「而家更新」
    if (S.set.data === 'wifi' && (!('connection' in navigator) || onCellular())) return 'cell';
    if (Date.now() - store.get('dbTime', 0) < 864e5) return 'fresh';
  }
  const cache = await caches.open('hkgo-data-v1').catch(() => null);
  try {
    const h = await fetch(DATA_URL, {method: 'HEAD', cache: 'no-store'}), m = store.get('dbMeta', null);
    if (m && m.lm && h.headers.get('last-modified') === m.lm) { store.set('dbTime', Date.now()); return 'same'; }
  } catch {}
  await download(cache, null, false);
  return 'new';
}
export async function loadDb(onProgress){
  let cache = null, cached = null;
  try { cache = await caches.open('hkgo-data-v1'); cached = await cache.match(DATA_URL); } catch {}
  if (cached) {
    try {
      const j = await cached.clone().json();
      setTimeout(() => refreshDb().catch(() => {}), 8000);   // 背景更新，下次開就用新資料
      return j;
    } catch {}
  }
  // App 版內置咗一份路線資料：第一次開唔使等下載 8 MB，背景再攞最新版
  if (window.HKGO_BUNDLED) {
    try {
      const j = await fetch('data/routeFareList.min.json').then(r => r.json());
      setTimeout(() => refreshDb(true).catch(() => {}), 8000);
      return j;
    } catch {}
  }
  return download(cache, onProgress);
}
export async function clearData(){ try { await caches.delete('hkgo-data-v1'); } catch {} store.del('dbTime'); store.del('dbMeta'); }

const cell = (lat, lng) => Math.floor(lat / 0.002) + ':' + Math.floor(lng / 0.002);
export function buildIndex(){
  const {DB, IDX, GRID, NUMS} = S;
  for (const [key, r] of Object.entries(DB.routeList)) {
    if (!NUMS.has(r.route)) NUMS.set(r.route, []);
    NUMS.get(r.route).push(key);
    for (const co of r.co) (r.stops[co] || []).forEach((id, seq) => {
      if (!IDX.has(id)) IDX.set(id, []);
      IDX.get(id).push({key, co, seq});
    });
  }
  for (const [id, s] of Object.entries(DB.stopList)) {
    if (!IDX.has(id) || !s.location) continue;
    const k = cell(s.location.lat, s.location.lng);
    if (!GRID.has(k)) GRID.set(k, []);
    GRID.get(k).push(id);
  }
}

/* ---------- 地理 ---------- */
export function dist(a, b){
  const R = 6371000, r = Math.PI / 180;
  const x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * R;
}
// 天氣（落雨、黃雨、紅雨、風球）會令步行慢啲：S.wx.factor 由 wx.js 按天文台資料設定
export const walkMin = m => Math.max(1, Math.ceil(m * 1.35 / (S.set.walk || 75) * (S.wx?.factor || 1)));
/* ---------- 出門預留：落樓 + 等𨋢（按樓層、有冇𨋢、地區密度同繁忙時間估計） ---------- */
// 平日朝早返工返學時間，𨋢大堂排隊耐好多
export function isLiftPeak(t = now()){
  const d = new Date(t + 288e5), m = d.getUTCHours() * 60 + d.getUTCMinutes(), wd = dayIdxAt(dayOff(t));
  return wd >= 1 && wd <= 5 && m >= 7 * 60 + 15 && m <= 9 * 60 + 15;
}
// 知道樓層：冇𨋢（村屋、唐樓）行樓梯每層約 18 秒；有𨋢 = 等𨋢 + 𨋢行 + 行出大堂
export function liftTime(floor, lift, peak = isLiftPeak()){
  floor = Math.max(0, Math.round(+floor || 0));
  if (floor === 0) return {min: 0, why: L('地下', 'ground floor')};
  const hasLift = lift ?? floor > 6;                 // 未講有冇𨋢：7 樓或以上當有𨋢
  if (!hasLift) return {min: Math.max(1, Math.round(floor * 0.3)), why: L(`${floor} 樓行樓梯`, `${floor}/F by stairs`)};
  const m = 0.5 + (peak ? 2.5 : 1.3) + floor * 0.04 + (floor > 20 ? 0.5 : 0);
  return {min: Math.max(1, Math.round(m)), why: L(`${floor} 樓搭𨋢${peak ? ' · 繁忙時間' : ''}`, `${floor}/F by lift${peak ? ' · rush hour' : ''}`)};
}
const HIGH = /邨|苑|城|花園|大廈|中心|廣場|閣|樓|園|court|garden|tower|plaza|cent(re|er)|estate|mansion|building|house(?=.*(estate|court))/i;
const LOW = /村屋|丁屋|村(?!.*[邨苑])|village|cottage|鄉/i;
const WALKUP = /唐樓|walk-?up/i;
const STATION = /(?:站|總站|轉車站|碼頭)(?:\s*[（(].*[)）])?$|\b(?:station|stn|terminus|interchange|pier)\b/i;
const OUTDOOR = /公園|泳灘|海濱|長廊|郊野|山頂|碼頭|球場|運動場|park\b|beach|promenade|pier/i;
// 港鐵主要轉車站站內步行分鐘（同站唔同綫）：深層／長通道站比跨月台站耐好多
export const MTR_XFER = {
  HOM: 4, ADM: 4, MEF: 5, HUH: 3, CEN: 5, HOK: 5, TST: 6, ETS: 6, QUB: 4,
  NAC: 3, KOT: 3, DIH: 3, SHW: 3, KOW: 3, SWH: 2, TAW: 2,
  MOK: 1, PRE: 1, YMT: 1, NOP: 1, YAT: 1, TIK: 1, LAK: 1, TKO: 1
};
export const mtrXferMin = id => MTR_XFER[id] ?? 2;
// 港鐵主要轉車站月台／車卡／通道貼士（提示跨月台或長通道轉乘）
export const MTR_TIPS = {
  MOK: () => L('跨月台轉車：觀塘綫 ↔ 荃灣綫行過對面月台即達（約 1 分鐘）', 'Cross-platform transfer: Kwun Tong ↔ Tsuen Wan opposite platform (~1 min)'),
  PRE: () => L('跨月台轉車：觀塘綫 ↔ 荃灣綫對面月台即達（近中段車卡最快）', 'Cross-platform transfer: Kwun Tong ↔ Tsuen Wan opposite platform (mid cars fastest)'),
  YMT: () => L('需上下層轉乘：建議企近扶手電梯車廂落／上月台（約 1–2 分鐘）', 'Multi-level transfer: stay near platform escalators (~1–2 min)'),
  ADM: () => L('四綫大站：港島／荃灣綫轉東鐵／南港島綫須搭長電梯落底層（預 4–5 分鐘）', '4-line hub: Island/Tsuen Wan ↔ East Rail/South Island uses deep escalators (allow 4–5 min)'),
  CEN: () => L('經收費區長通道及自動行人道往返中環／香港站（預 5–6 分鐘）', 'Central ↔ Hong Kong link via moving-walkway tunnel (allow 5–6 min)'),
  HOK: () => L('經收費區長通道及自動行人道往返香港／中環站（預 5–6 分鐘）', 'Hong Kong ↔ Central link via moving-walkway tunnel (allow 5–6 min)'),
  TST: () => L('經長地下行人隧道往返尖沙咀／尖東站（有自動行人道，預 6 分鐘）', 'TST ↔ East TST via long moving-walkway subway (allow 6 min)'),
  ETS: () => L('經長地下行人隧道往返尖東／尖沙咀站（有自動行人道，預 6 分鐘）', 'East TST ↔ TST via long moving-walkway subway (allow 6 min)'),
  MEF: () => L('荃灣綫 ↔ 屯馬綫需經長轉乘通道及電梯（預 5 分鐘）', 'Tsuen Wan ↔ Tuen Ma uses a long connecting passage (allow 5 min)'),
  HUH: () => L('東鐵綫 ↔ 屯馬綫屬上下層轉乘，跟「轉綫」指示搭扶手電梯（預 3–4 分鐘）', 'East Rail ↔ Tuen Ma multi-level transfer. Follow escalator signs (allow 3–4 min)'),
  HOM: () => L('觀塘綫 ↔ 屯馬綫相隔多層，須經長扶手電梯或𨋢轉乘（預 4 分鐘）', 'Kwun Tong ↔ Tuen Ma spans deep levels via long escalators (allow 4 min)'),
  KOT: () => L('東鐵綫 ↔ 觀塘綫經大堂或通道轉乘，繁忙時間建議預 3–4 分鐘', 'East Rail ↔ Kwun Tong via concourse/subway (allow 3–4 min in peak)'),
  DIH: () => L('觀塘綫 ↔ 屯馬綫經大堂扶手電梯轉乘，近中段車卡較快（預 3 分鐘）', 'Kwun Tong ↔ Tuen Ma via concourse escalators (mid-train faster, allow 3 min)'),
  TAW: () => L('東鐵綫 ↔ 屯馬綫經月台層天橋／大堂轉乘（預 2–3 分鐘）', 'East Rail ↔ Tuen Ma via platform bridge/concourse (allow 2–3 min)'),
  NAC: () => L('東涌綫 ↔ 屯馬綫經大堂扶手電梯轉乘（預 3 分鐘）', 'Tung Chung ↔ Tuen Ma via concourse escalators (allow 3 min)'),
  LAK: () => L('跨月台轉車：荃灣綫 ↔ 東涌綫行過對面月台即達（約 1 分鐘）', 'Cross-platform transfer: Tsuen Wan ↔ Tung Chung opposite platform (~1 min)'),
  YAT: () => L('跨月台轉車：觀塘綫 ↔ 將軍澳綫對面月台即達（約 1 分鐘）', 'Cross-platform transfer: Kwun Tong ↔ Tseung Kwan O opposite platform (~1 min)'),
  TIK: () => L('跨月台轉車：觀塘綫 ↔ 將軍澳綫對面月台即達（約 1 分鐘）', 'Cross-platform transfer: Kwun Tong ↔ Tseung Kwan O opposite platform (~1 min)'),
  TKO: () => L('往康城／寶琳分岔站：請留意月台目的地顯示屏及廣播（約 1–2 分鐘）', 'LOHAS Park / Po Lam split: check platform destination displays (~1–2 min)'),
  NOP: () => L('跨月台轉車：港島綫 ↔ 將軍澳綫對面月台即達（約 1 分鐘）', 'Cross-platform transfer: Island ↔ Tseung Kwan O opposite platform (~1 min)'),
  QUB: () => L('港島綫 ↔ 將軍澳綫屬深層長通道轉乘，比北角站轉慢（預 4–5 分鐘）', 'Island ↔ Tseung Kwan O uses deep passages. Slower than North Point (allow 4–5 min)'),
  SUN: () => L('跨月台轉車：東涌綫 ↔ 迪士尼綫對面月台即達（約 1 分鐘）', 'Cross-platform transfer: Tung Chung ↔ Disneyland Resort (~1 min)'),
  TSY: () => L('東涌綫 ↔ 機場快綫上下層轉乘，留意機場快綫須另付車費（約 2–3 分鐘）', 'Tung Chung ↔ Airport Express across levels (separate AEL fare, ~2–3 min)')
};
export function mtrTip(sta){
  const code = String(sta?.id || sta || '').replace(/^mtr:/i, '').toUpperCase();
  const fn = MTR_TIPS[code];
  return fn ? fn() : '';
}
export const isAirportBus = r => !!r && /^(?:A|NA)\d/.test(r.route || '') && r.co?.some(c => c === 'ctb' || c === 'kmb' || c === 'nlb');
// 出門要幾耐（分鐘）同原因。由車站／港鐵站出發 = 0
// 手機定位：只有喺已儲存嘅地點附近（屋企、公司…）先當人喺樓上；喺街就唔加落樓時間
const isGpsPt = p => p.mode === 'gps' || (p.here && S.here?.mode === 'gps') || /^(你嘅位置|而家位置|Your location|Current location)$/.test(p.label || '');
const nearSaved = p => { const P = S.places || {}, r = 120 + (p.mode === 'gps' ? Math.min(60, (p.acc || 0) / 2) : 0); return [P.home, P.work, ...(P.custom || [])].filter(x => x && x.lat != null && dist(x, p) < r); };
let doorMemo = {k: '', t: 0, v: null};
export function doorInfo(from, t = now()){
  if (!from || from.kind === 'stop' || from.noDoor) return {min: 0, why: ''};
  const peak = isLiftPeak(t), k = [peak, from.lat, from.lng, from.label, from.mode, from.here, Math.round((from.acc || 0) / 20), S.set.doorMode, S.set.door, JSON.stringify([S.places?.home, S.places?.work, S.places?.custom])].join('|');
  if (doorMemo.k === k && Date.now() - doorMemo.t < 5000) return doorMemo.v;
  const v = doorCalc(from, peak);
  doorMemo = {k, t: Date.now(), v};
  return v;
}
function doorCalc(from, peak){
  const gps = isGpsPt(from), mine = nearSaved(from);
  const name = gps ? '' : (from.label || '') + ' ' + (from.name?.zh || '') + ' ' + (from.name?.en || '');
  if (STATION.test(name)) return {min: 0, why: ''};
  if (gps && !mine.length && (S.set.doorMode !== 'manual' || S.places?.home || S.places?.work || S.places?.custom?.length)) return {min: 0, why: ''};
  if (S.set.doorMode === 'manual') return {min: S.set.door ?? 3, why: L('你嘅設定', 'your setting')};
  // 屋企、公司、常用地點填咗樓層：用樓層計（最準）
  for (const p of mine) if (p.floor != null && p.floor !== '') return liftTime(p.floor, p.lift, peak);
  // 地方名：村屋低矮、屋苑大廈高
  if (OUTDOOR.test(name)) return {min: 0, why: L('戶外地方', 'outdoors')};
  if (LOW.test(name)) return {min: 1, why: L('村屋／低矮樓宇', 'low-rise / village house')};
  if (WALKUP.test(name)) return {min: 2, why: L('唐樓行樓梯', 'walk-up building')};
  // 附近車站多 = 市區高樓；少 = 郊區低矮
  const n = S.GRID.size ? stopsWithin(from, 300).length : 12;
  if (HIGH.test(name) || n >= 12) return {min: peak ? 4 : 3, why: L(`高樓地區${peak ? ' · 繁忙時間' : ''}`, `high-rise area${peak ? ' · rush hour' : ''}`)};
  if (n >= 4) return {min: 2, why: L('中等密度地區', 'medium-density area')};
  return {min: 1, why: L('低密度地區，多數唔使搭𨋢', 'low-density area, usually no lift')};
}
export const doorMin = from => doorInfo(from).min;
// 由而家位置去到一個站要幾多分鐘（落樓＋行路）；人已經企喺站度就係 0。附近、常用路線、路線頁全部用呢個
export const reachMin = d => { const h = S.here, door = doorMin(h); return !door && h?.mode === 'gps' && d <= 35 && (h.acc || 99) <= 40 ? 0 : walkMin(d) + door; };
// 喺屋企／公司講「出門」，喺街就講「行過去」
export const goText = left => doorMin(S.here) ? (left <= 0 ? L('而家出門', 'Leave now') : L(`${left} 分鐘後出門`, `Leave in ${left} min`)) : left <= 0 ? L('而家行過去', 'Walk there now') : L(`${left} 分鐘後行過去`, `Walk there in ${left} min`);
export const inHK = p => p.lat > HK.s && p.lat < HK.n && p.lng > HK.w && p.lng < HK.e;
// 句子中間嘅「Your location」唔使大楷
export const inText = s => s === 'Your location' ? 'your location' : s;
export const stopLoc = id => S.DB.stopList[id]?.location;
export const stopName = id => nm(S.DB.stopList[id]?.name);
export function stopsWithin(p, r){
  const out = [], span = Math.ceil(r / 200) + 1, cy = Math.floor(p.lat / 0.002), cx = Math.floor(p.lng / 0.002);
  for (let i = -span; i <= span; i++) for (let j = -span; j <= span; j++)
    for (const id of S.GRID.get((cy + i) + ':' + (cx + j)) || []) {
      const d = dist(p, S.DB.stopList[id].location);
      if (d <= r) out.push({id, d});
    }
  return out.sort((a, b) => a.d - b.d);
}
export function bearing(a, b){
  const r = Math.PI / 180, y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
export const compass = deg => {
  const i = Math.round(deg / 45) % 8;
  return L(['北', '東北', '東', '東南', '南', '西南', '西', '西北'][i], ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][i]);
};

/* ---------- 時間表（處理埋 24:00 之後嘅班次） ---------- */
const toM = x => (+x.slice(0, 2)) * 60 + (+x.slice(2, 4));
const nowM = () => { const d = new Date(now() + 288e5); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
export function dayIdxAt(off){
  const hk = new Date(now() + 288e5 + off * 864e5);
  const ymd = hk.toISOString().slice(0, 10).replace(/-/g, '');
  return (S.DB.holidays || []).includes(ymd) ? 0 : hk.getUTCDay();
}
export const dayIdx = () => dayIdxAt(0);
export const isHoliday = () => dayIdxAt(0) === 0 || dayIdxAt(0) === 6;
// 某一日（d = 由今日起計第幾日）嘅班次，以嗰日零時計分鐘；前一日時間表入面 24:00 之後嘅班次都計埋
function freqDay(r, d){
  const out = [];
  for (const off of [0, -1]) {
    const di = dayIdxAt(d + off);
    for (const [sd, v] of Object.entries(r.freq || {})) {
      if (String(S.DB.serviceDayMap?.[sd]?.[di]) !== '1') continue;
      for (const [st, x] of Object.entries(v)) {
        const s0 = toM(st) + off * 1440, e0 = x ? toM(x[0]) + off * 1440 : null;
        if (off === -1 && (e0 ?? s0) < 0) continue;
        out.push({s: s0, e: e0, hw: x ? +x[1] : null, today: off === 0});
      }
    }
  }
  return out.sort((a, b) => a.s - b.s);
}
export const todayFreq = r => freqDay(r, 0);
const fmtM = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
// 港鐵各綫及輕鐵官方總站頭尾班車參考時間（分鐘，超過 1440 代表翌日凌晨）
const MTR_HOURS = {
  AEL: [350, 1488], TCL: [361, 1490], TML: [345, 1495], TKL: [360, 1512], EAL: [330, 1468],
  SIL: [360, 1505], TWL: [360, 1494], ISL: [360, 1498], KTL: [360, 1495], DRL: [375, 1485]
};
const LRT_HOURS = [330, 1490];
// 巴士公司會將同一條線拆做幾個班次類別（例如 11 號朝早由鑽石山站開），站序有少少唔同。
// 搵返同號碼、同終點嘅兄弟班次；有 stop 就要經嗰個站，有 alight 就要之後先到嗰個站
const sibCache = new WeakMap(), destCore = r => String(r.dest?.zh || '').split(/[(（]/)[0].replace(/\s/g, '');
export function busSibs(r, co, stop, alight){
  if (!['kmb', 'ctb', 'nlb'].includes(co) || !S.NUMS) return [];
  let m = sibCache.get(r), all = m?.[co];
  if (!all) { const st = new Set(r.stops[co]), dc = destCore(r); all = (S.NUMS.get(r.route) || []).map(k => S.DB.routeList[k]).filter(x => x !== r && x.stops[co] && destCore(x) === dc && (co === 'nlb' || x.bound?.[co] === r.bound?.[co]) && x.stops[co].filter(id => st.has(id)).length >= 5); sibCache.set(r, {...m, [co]: all}); }
  if (!stop) return all;
  return all.filter(x => { const i = x.stops[co].indexOf(stop); return i >= 0 && (!alight || x.stops[co].indexOf(alight, i + 1) > i); });
}
export function serviceInfo(r, sibs){
  if (!r) return null;
  const f = [r, ...(sibs || busSibs(r, r.co?.[0]))].flatMap(todayFreq), td = f.filter(x => x.today);
  if (td.length) {
    const first = Math.min(...td.map(x => x.s)), last = Math.max(...td.map(x => x.e ?? x.s)), n = nowM();
    const cur = f.find(x => x.e != null && x.s <= n && n <= x.e);
    return {first: fmtM(first), last: fmtM(last), firstM: first, lastM: last, overnight: last >= 1440, hw: cur ? Math.round(cur.hw / 60) : null, approx: false};
  }
  const co = r.co?.[0];
  if (co === 'mtr') {
    const h = MTR_HOURS[r.route] || [355, 1490];
    return {first: fmtM(h[0]), last: fmtM(h[1]), firstM: h[0], lastM: h[1], overnight: h[1] >= 1440, hw: null, approx: true};
  }
  if (co === 'lightRail') {
    return {first: fmtM(LRT_HOURS[0]), last: fmtM(LRT_HOURS[1]), firstM: LRT_HOURS[0], lastM: LRT_HOURS[1], overnight: true, hw: null, approx: true};
  }
  return null;
}
// 估算某個車站（seq）嘅頭尾班車時間（按總站開車時間 + 預計車程推算）
export function stopServiceInfo(r, co, seq = 0){
  const id = r?.stops?.[co]?.[seq], sibs = id ? busSibs(r, co, id) : [], si = serviceInfo(r, []);
  if (!si) return null;
  const at = (x, m, q) => m + (q > 0 ? Math.round(rideMin(x, co, 0, q, hkMidnight() + m * 60000)) : 0), off = seq > 0 ? 1 : 0;
  let fm = at(r, si.firstM, seq), lm = at(r, si.lastM, seq);
  for (const x of sibs) { const s = serviceInfo(x, []), q = x.stops[co].indexOf(id); if (s && !s.approx) { fm = Math.min(fm, at(x, s.firstM, q)); lm = Math.max(lm, at(x, s.lastM, q)); } }
  const n = nowM(), adjN = n < 240 && lm >= 1440 ? n + 1440 : n;
  const nearLast = lm - adjN >= -5 && lm - adjN <= 20;
  const night = (co === 'mtr' || co === 'lightRail') && railNight(r, now()) && minOfDay(now()) < 300;      // 節日通宵行車（5 點後嗰啲可能只係頭班車）：唔好再話「就快尾班車」
  return {first: fmtM(fm), last: fmtM(lm), overnight: lm >= 1440, approx: si.approx || off > 0, nearLast: nearLast && !night, night};
}
// 今晚呢條線喺第 seq 個站嘅尾班時間（時間戳）；過咗零時但係琴日嘅尾班車未走，就用琴日嗰班
export function lastDepAt(r, co, seq = 0){
  const si = serviceInfo(r, []); if (!si || si.lastM == null) return null;
  // 鐵路得總站參考時間：唔加行車時間，寧願早報都唔好報遲
  const lm = si.lastM + (co === 'mtr' || co === 'lightRail' || !seq ? 0 : Math.round(rideMin(r, co, 0, seq, hkMidnight() + si.lastM * 60000))), mid = hkMidnight();
  const y = mid + (lm - 1440) * 60000;
  return {t: lm >= 1440 && y > now() ? y : mid + lm * 60000, approx: !!si.approx};
}
// 港鐵、輕鐵冇時間表資料：按一般服務時間估算（大約 01:15–05:45 冇車；機場快綫、各綫首尾班車略有不同）
export const RAIL_CLOSE = 75, RAIL_OPEN = 345;
const minOfDay = t => { const d = new Date(t + 288e5); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
export const railOpenAt = t => { const m = minOfDay(t); return !(m >= RAIL_CLOSE && m < RAIL_OPEN); };
// 節日通宵行車：由實時班次得知邊幾條綫凌晨仲有車（eta.js nightRailCheck），唔靠日曆估。只信 15 分鐘內嘅結果，最遠推算到 3 個鐘後
const nightRail = {at: 0, on: new Set()};
export const setNightRail = on => { nightRail.at = now(); nightRail.on = on; };
export const nightRailSig = () => now() - nightRail.at < 15 * 60000 ? [...nightRail.on].sort().join() : '';
export const railNight = (r, t) => !railOpenAt(t) && now() - nightRail.at < 15 * 60000 && t - now() < 3 * 3600e3 && nightRail.on.has(r.co[0] + String(r.route).replace('*', ''));
export const railRuns = (r, t) => railOpenAt(t) || railNight(r, t);
// 由 t 開始，下一次港鐵／輕鐵有車嘅時間
export const railNextOpen = (t, r) => railOpenAt(t) || (r && railNight(r, t)) ? t : t + (RAIL_OPEN - minOfDay(t)) * 60000 - (t % 60000);
export const hasFreq = r => !!r?.freq && Object.keys(r.freq).length > 0;
const NIGHT = /^N\d/;                               // 通宵線冇時間表：只當夜晚 11 點到朝早 6 點半有車
// 某個時間有冇行（有時間表先判斷；巴士冇時間表當有；港鐵、輕鐵按服務時間）
export function runningAt(r, t){
  const co = r.co?.[0];
  if (co === 'mtr' || co === 'lightRail') return railRuns(r, t);
  if (!hasFreq(r)) return !NIGHT.test(r.route || '') || minOfDay(t) >= 1380 || minOfDay(t) < 390;
  const base = hkMidnight(), d = Math.floor((t - base) / 864e5), m = Math.floor((t - base - d * 864e5) / 60000);
  return freqDay(r, d).some(x => m >= x.s - 45 && m <= (x.e ?? x.s) + 45);
}
export const runningNow = r => runningAt(r, now());
// 每條路線累積行車時間（分鐘），港鐵按綫路速度 + 停站時間計
const MTR_SPEED = {AEL: 1450, TCL: 1100, EAL: 950, TML: 850};
// 渡輪航程（分鐘）：運輸署公布嘅航行時間，有上下限就用較長嗰個；中環—長洲、屯門—大澳按普通船計
const FERRY_MIN = {CECC: 60, CCCE: 60, CEMW: 40, MWCE: 40, KF3: 30, KF2: 27, KF1: 40, KF4: 10, HHNP: 8, NPHH: 8, KCNP: 14, NPKC: 14, 7059: 16, 7056: 12, 7021: [12, 12], 7025: 98, 7000004: 52, IICHCMUW: 36, IIMUWPEC: 20, IIPECMUW: 20};
// 東鐵綫、屯馬綫每段車程（分鐘）：用同一班列車去每個站嘅官方實時時間量度，再對返全程 73 分鐘（屯馬綫）。以前按距離估，上水去會展會估少 6 分鐘
const MTR_SEG = {EAL: 'LOW 5 SHS 2 FAN 6 TWO 2.5 TAP 5.5 UNI 3.5 FOT 3 SHT 2.5 TAW 5 KOT 3.5 MKK 4.5 HUH 3 EXC 2 ADM',
  TML: 'TUM 2.9 SIH 4.2 TIS 2.9 LOP 1.9 YUL 3.8 KSR 6.2 TWW 4.3 MEF 2.9 NAC 2.4 AUS 2.9 ETS 1.9 HUH 1.9 HOM 2.4 TKW 2.4 SUW 1.4 KAT 2.9 DIH 4.3 HIK 2.4 TAW 1.9 CKT 1.9 STW 2.9 CIO 1.9 SHM 3.3 TSH 2.4 HEO 1.9 MOS 2.9 WKS'};
const segMap = {};
for (const [ln, t] of Object.entries(MTR_SEG)) { const a = t.split(' '); for (let i = 0; i + 2 < a.length; i += 2) segMap[ln + a[i] + a[i + 2]] = segMap[ln + a[i + 2] + a[i]] = +a[i + 1]; }
Object.assign(segMap, {EALLMCSHS: 7, EALSHSLMC: 7});
const cumCache = new WeakMap();
export function cumTimes(r, co){
  let m = cumCache.get(r); if (!m) { m = {}; cumCache.set(r, m); }
  if (m[co]) return m[co];
  const st = r.stops[co] || [], n = st.length, seg = [];
  for (let k = 0; k < n - 1; k++) { const a = stopLoc(st[k]), b = stopLoc(st[k + 1]); seg.push(a && b ? dist(a, b) : 400); }
  // 巴士、小巴：每個站停車約 40 秒，頭 800 米市區速度，跟住主要道路，再長就當高速公路；再按官方全程時間微調。
  // 用 96 條九巴線、1,760 段實時到站校準過（以前按距離平均分，市區短途會估得太快，例如旺角去深水埗 3 分鐘）。
  // 嶼巴、小巴冇得校準，而且好多站冇人就飛站：有官方全程時間就跟足
  const town = co === 'kmb' || co === 'ctb', stopT = town ? .65 : .35;
  const raw = seg.map(d => { const m = d * 1.3; return stopT + Math.min(m, 800) / 370 + Math.min(Math.max(0, m - 800), 3200) / 700 + Math.max(0, m - 4000) / 1200; });
  const fit = +r.jt > 0 ? Math.min(1.8, Math.max(.6, (+r.jt / (raw.reduce((x, y) => x + y, 0) || 1)) ** (town ? .35 : 1))) : 1;
  const sail = FERRY.has(co) ? FERRY_MIN[r.route] : null, sea = seg.reduce((x, y) => x + y, 0) || 1;
  const c = [0];
  for (let k = 0; k < seg.length; k++) {
    let t;
    if (co === 'mtr') t = segMap[r.route + st[k] + st[k + 1]] || 0.6 + seg[k] / (MTR_SPEED[r.route] || 700);
    else if (co === 'lightRail') t = 0.4 + seg[k] / 350;
    else if (FERRY.has(co)) t = Array.isArray(sail) ? sail[k] : sail ? sail * seg[k] / sea : seg[k] / 400;
    else t = raw[k] * fit;
    c.push(c[k] + t);
  }
  return (m[co] = c);
}
// 深夜清晨路面冇車、少人上落：巴士快好多。用九巴通宵線同一架車去每個站嘅實時時間比較，日間計法會估多 39%
const ROAD = new Set(['kmb', 'ctb', 'nlb', 'gmb', 'lrtfeeder']), ROAD_F = [[0, .8], [45, .73], [300, .73], [390, 1], [1380, 1], [1440, .8]];      // [鐘數（分鐘）, 倍數]，中間按比例
export function roadF(co, t = now()){
  if (!ROAD.has(co)) return 1;
  const m = minOfDay(t); let k = 0; while (k < ROAD_F.length - 2 && ROAD_F[k + 1][0] <= m) k++;
  const [a, x] = ROAD_F[k], [b, y] = ROAD_F[k + 1]; return x + (y - x) * (m - a) / (b - a);
}
export function rideMin(r, co, i, j, t){
  if (j == null || j <= i) return 0;
  const c = cumTimes(r, co);
  return ((c[j] ?? c[c.length - 1]) - (c[i] ?? 0)) * roadF(co, t);
}
// 港鐵、輕鐵實時資料只得頭幾班：之後嘅按最近嘅班距一班班推算，唔好求其加個平均等候時間，
// 否則首頁話「2 分鐘後出門」，一撳倒數真實班次出咗，就變「夠鐘出門」
export function railNext(list, t){
  const a = (list || []).map(e => e.t).sort((x, y) => x - y), n = a.length;
  if (n < 2 || t - a[n - 1] > 20 * 60000) return null;
  const gap = Math.min(15 * 60000, Math.max(2 * 60000, (a[n - 1] - a[0]) / (n - 1)));
  return a[n - 1] + gap * Math.max(1, Math.ceil((t - 30000 - a[n - 1]) / gap));
}
// 港鐵平均班距（分鐘）：平日朝早繁忙、平日黃昏繁忙、平日非繁忙、星期六、星期日及假期（港鐵公司公布，有上下限就取中間）
const MTR_HW = {ISL: [1.9, 2.1, 4.3, 3.9, 4.3], TWL: [2.1, 2.1, 4.3, 3.2, 4], KTL: [2.1, 2.3, 4.3, 3.8, 4], TKL: [2.5, 2.5, 5.3, 3.8, 5.3], SIL: [3.3, 3.3, 6.3, 5.3, 6],
  TCL: [7, 6.5, 8.5, 8.3, 8.3], DRL: [5, 5, 10, 7.5, 7.5], TML: [2.9, 3.4, 6.5, 6, 6.7], EAL: [4.1, 3.2, 6, 5.9, 5.9], AEL: [10, 10, 10, 10, 10], LHP: [6.7, 6.7, 11.5, 9.1, 11.5], LMC: [11.5, 8.2, 11, 11, 11]};
export const dayOff = t => Math.floor((t - hkMidnight()) / 864e5);
function mtrHeadway(r, t){
  const st = r.stops.mtr || [], k = st.includes('LHP') ? 'LHP' : st.includes('LMC') ? 'LMC' : r.route, h = MTR_HW[k] || [3, 3, 5, 5, 5];
  const d = dayIdxAt(dayOff(t)), m = minOfDay(t);
  const v = d === 0 ? h[4] : d === 6 ? h[3] : m >= 450 && m < 570 ? h[0] : m >= 1020 && m < 1170 ? h[1] : h[2];
  return m < 390 || m >= 1380 ? Math.max(v, 9) : v;      // 清晨同深夜班次疏啲
}
// 平均要等幾耐：t 係大約幾點去到車站（預先規劃就唔係而家）
const waitCache = new WeakMap();
export function avgWait(r, co, t = now()){
  if (co === 'mtr') return mtrHeadway(r, t) / 2;
  if (co === 'lightRail') return 5;
  const b = Math.floor(t / 1800e3), hit = waitCache.get(r);
  if (hit && hit.b === b) return hit.w;
  let w = 8;
  if (hasFreq(r)) {
    const d = dayOff(t), m = Math.floor((t - hkMidnight() - d * 864e5) / 60000), f = freqDay(r, d);
    const cur = f.find(x => x.e != null && x.hw && x.s <= m && m <= x.e);
    if (cur) w = Math.min(20, cur.hw / 120);
    else {                                               // 逐班列出嘅時間表（例如渡輪）：前後兩班相隔嘅一半
      const ss = f.map(x => x.s), nx = ss.find(x => x >= m), pv = ss.filter(x => x < m).pop();
      if (nx != null) w = Math.min(30, Math.max(3, pv != null ? (nx - pv) / 2 : nx - m));
    }
  }
  waitCache.set(r, {b, w});
  return w;
}
// 按時間表推算下幾班（渡輪用）
export function nextDepartures(r, co, seq, n = 3){
  const out = [], t0 = now(), mid = hkMidnight(), off = rideMin(r, co, 0, seq) * 60000;
  for (const f of todayFreq(r)) {
    if (!f.hw) { const t = mid + f.s * 60000 + off; if (t > t0 - 60000) out.push(t); continue; }
    for (let m = f.s; m <= f.e; m += f.hw / 60) { const t = mid + m * 60000 + off; if (t > t0 - 60000) { out.push(t); if (out.length > n + 6) break; } }
  }
  return out.sort((a, b) => a - b).slice(0, n);
}
// 由某個時間（可以係聽日）開始，按時間表搵下一班喺呢個站嘅時間
export function nextDepAfter(r, co, seq, t){
  if (!r.freq || !Object.keys(r.freq).length) return null;
  const off = rideMin(r, co, 0, seq, t) * 60000, base = hkMidnight(), d0 = Math.floor((t - base) / 864e5);
  for (let d = d0; d <= d0 + 1; d++) {
    const mid = base + d * 864e5; let best = null;
    for (const o of [0, -1]) {
      const di = dayIdxAt(d + o);
      for (const [sd, v] of Object.entries(r.freq)) {
        if (String(S.DB.serviceDayMap?.[sd]?.[di]) !== '1') continue;
        for (const [st, x] of Object.entries(v)) {
          const s0 = toM(st) + o * 1440, e0 = x ? toM(x[0]) + o * 1440 : null;
          if (o === -1 && (e0 ?? s0) < 0) continue;
          if (!x) { const tt = mid + s0 * 60000 + off; if (tt >= t && (best == null || tt < best)) best = tt; continue; }
          for (let m = s0; m <= e0; m += +x[1] / 60) { const tt = mid + m * 60000 + off; if (tt >= t) { if (best == null || tt < best) best = tt; break; } }
        }
      }
    }
    if (best != null) return best;
  }
  return null;
}
// 搜尋路線用：t 去到車站，跟時間表要等幾耐（分鐘）。疏班車差一班就等成個鐘，用平均數會計錯
const depCache = new WeakMap();
export function waitAfter(r, co, seq, t){
  if (co === 'mtr' || co === 'lightRail' || !hasFreq(r)) return avgWait(r, co, t);
  const b = Math.floor(t / 3600e3); let m = depCache.get(r);
  if (!m) depCache.set(r, m = new Map());
  let a = m.get(b);
  if (!a) {
    const lo = b * 3600e3 - 3 * 3600e3, hi = lo + 8 * 3600e3, base = hkMidnight(); a = [];
    for (let d = dayOff(lo); d <= dayOff(hi); d++) for (const f of freqDay(r, d)) {
      const z = base + d * 864e5, step = f.e != null && f.hw ? f.hw / 60 : 0;
      for (let k = f.s; k <= (step ? f.e : f.s); k += step || 1) { const x = z + k * 60000; if (x >= lo && x <= hi) a.push(x); }
    }
    a.sort((x, y) => x - y);
    if (m.size > 8) m.clear();
    m.set(b, a);
  }
  const off = rideMin(r, co, 0, seq, t) * 60000, want = t - off - 30000; let i = 0, j = a.length;
  while (i < j) { const k = (i + j) >> 1; if (a[k] < want) i = k + 1; else j = k; }
  return i < a.length ? Math.max(0, (a[i] + off - t) / 60000) : 90;
}
// 冇啱嘅實時班次時，按時間表估下一班（規劃、首頁同倒數一定要用同一個計法，否則兩邊時間唔夾）。
// 營辦商有回覆但冇講有車：10 分鐘內就唔好話有車；有實時班次但全部趕唔切：由最後嗰班之後再數
const LIVE_CO = new Set(['kmb', 'ctb', 'gmb', 'nlb', 'lrtfeeder']);
export function guessDep(r, co, seq, t, res){
  const l = res?.list || [];
  if (res && !res.err && LIVE_CO.has(co)) t = Math.max(t, l.length ? l[l.length - 1].t + 120000 : now() + 600000);
  const x = nextDepAfter(r, co, seq, t - 30000);
  return x && x - t < 2.5 * 3600e3 ? x : null;
}
// 相反：T 之前（包括 T）呢個站最後一班，計「幾點前到」用
export function lastDepBefore(r, co, seq, T){
  if (!hasFreq(r)) return null;
  const off = rideMin(r, co, 0, seq, T), base = hkMidnight(), d0 = Math.floor((T - off * 60000 - base) / 864e5);
  for (const d of [d0, d0 - 1]) {
    const mid = base + d * 864e5, lim = (T - mid) / 60000 - off; let best = null;
    for (const f of freqDay(r, d)) {
      if (f.s > lim) continue;
      const m = f.e == null || !f.hw ? f.s : f.s + Math.floor((Math.min(lim, f.e) - f.s) / (f.hw / 60)) * f.hw / 60;
      if (best == null || m > best) best = m;
    }
    if (best != null) return mid + (best + off) * 60000;
  }
  return null;
}
/* ---------- 專線小巴：同一條線嘅唔同班次（例如屯門 43 早上 06:00–09:00 唔經嘉和里山路） ---------- */
// 小巴資料嘅 serviceType 只係政府 route_id 嘅次序，唔代表「特別班」：要同「同號碼、同起終點」嘅兄弟班次比較先知邊款係特別班
const vNorm = s => String(s || '').replace(/[\s()（）,，.\-]/g, '').toLowerCase();
const vSig = r => r.route + '|' + vNorm(r.orig?.zh) + '|' + vNorm(r.dest?.zh);
let varIdx = null, varDb = null;
function variantIndex(){
  if (varIdx && varDb === S.DB) return varIdx;
  varDb = S.DB; varIdx = new Map();
  for (const [k, r] of Object.entries(S.DB?.routeList || {})) {
    if (r.co?.[0] !== 'gmb') continue;
    const sg = vSig(r); let a = varIdx.get(sg); if (!a) varIdx.set(sg, a = []); a.push(k);
  }
  return varIdx;
}
const dayCount = sd => (S.DB.serviceDayMap?.[sd] || []).filter(x => String(x) === '1').length || 1;
// 每星期服務幾多分鐘：服務時間最長嗰款當「正常班次」
function weekMins(r){
  let t = 0;
  for (const [sd, v] of Object.entries(r.freq || {})) for (const [st, x] of Object.entries(v)) {
    const len = x ? (toM(x[0]) - toM(st) + 1440) % 1440 : 1;
    t += dayCount(sd) * len;
  }
  return t;
}
// 同一條小巴線嘅所有班次 [[key, r], …]，正常班次排第一；冇其他班次就 null
export function routeVariants(r){
  if (r?.co?.[0] !== 'gmb') return null;
  const ks = variantIndex().get(vSig(r)) || [];
  if (ks.length < 2) return null;
  return ks.map(k => [k, S.DB.routeList[k]]).sort((a, b) => weekMins(b[1]) - weekMins(a[1]) || (b[1].stops.gmb?.length || 0) - (a[1].stops.gmb?.length || 0) || String(a[1].serviceType).localeCompare(String(b[1].serviceType)));
}
// 係咪特別班：小巴睇兄弟班次；巴士沿用 serviceType（九巴 1 = 正常班）
export function isSpecialSvc(r){
  if (!r) return false;
  if (r.co?.[0] === 'gmb') { const v = routeVariants(r); return !!v && v[0][1] !== r; }
  return String(r.serviceType) !== '1';
}
// 服務時間（全部日子合埋）同邊幾日行
function svcSpan(r){
  let first = null, last = null; const days = new Set();
  for (const [sd, v] of Object.entries(r.freq || {})) {
    (S.DB.serviceDayMap?.[sd] || []).forEach((x, i) => { if (String(x) === '1') days.add(i); });
    for (const [st, x] of Object.entries(v)) {
      const s = toM(st); let e = x ? toM(x[0]) : s; if (e < s) e += 1440;
      if (first == null || s < first) first = s;
      if (last == null || e > last) last = e;
    }
  }
  if (first == null) return null;
  const has = d => days.has(d), n = days.size;
  let dz = '', de = '';
  if (n && n < 7) {
    if (n === 5 && [1, 2, 3, 4, 5].every(has)) { dz = '平日'; de = 'Weekdays'; }
    else if (n === 6 && [1, 2, 3, 4, 5, 6].every(has)) { dz = '星期一至六'; de = 'Mon–Sat'; }
    else if ([0, 6].every(has) && n === 2) { dz = '週末及假日'; de = 'Weekends & holidays'; }
    else if (n === 1 && has(0)) { dz = '星期日及假日'; de = 'Sun & holidays'; }
    else if (n === 1 && has(6)) { dz = '星期六'; de = 'Saturdays'; }
  }
  return {first, last, dz, de};
}
const roadOf = id => (S.DB.stopList[id]?.name?.zh || '').split(/[,，]/)[0].trim();
// 一款班次同正常班次有咩唔同：「06:00–09:00 · 不經嘉和里山路」；冇其他班次就 null
export function variantNote(r){
  const v = routeVariants(r); if (!v) return null;
  const main = v[0][1], sp = svcSpan(r), zh = [], en = [];
  if (sp) { zh.push(`${sp.dz ? sp.dz + ' ' : ''}${fmtM(sp.first)}–${fmtM(sp.last)}`); en.push(`${sp.de ? sp.de + ' ' : ''}${fmtM(sp.first)}–${fmtM(sp.last)}`); }
  if (main !== r) {
    const mine = r.stops.gmb || [], base = main.stops.gmb || [];
    const myRoads = new Set(mine.map(roadOf)), baseRoads = new Set(base.map(roadOf));
    const skip = [...baseRoads].filter(x => x && !myRoads.has(x)).slice(0, 2), via = [...myRoads].filter(x => x && !baseRoads.has(x)).slice(0, 2);
    if (skip.length) { zh.push('不經' + skip.join('、')); en.push('skips ' + skip.join(', ')); }
    if (via.length) { zh.push('經' + via.join('、')); en.push('via ' + via.join(', ')); }
    if (!skip.length && !via.length && mine.length !== base.length) { const d = base.length - mine.length; zh.push(d > 0 ? `少停 ${d} 個站` : `多停 ${-d} 個站`); en.push(d > 0 ? `${d} fewer stops` : `${-d} more stops`); }
  }
  return zh.length ? {zh: zh.join(' · '), en: en.join(' · ')} : null;
}
// 政府小巴資料嘅官方班次說明（例如「正常班次 (不經嘉和里山路)」），撳入路線先攞
const gmbDescCache = new Map();
export function gmbDesc(r){
  const id = r?.gtfsId; if (!id || r.co?.[0] !== 'gmb') return Promise.resolve(null);
  if (!gmbDescCache.has(id)) gmbDescCache.set(id, fetch(`https://data.etagmb.gov.hk/route/${encodeURIComponent(id)}`).then(x => x.json())
    .then(j => { const d = j?.data?.[0]; return d ? {zh: d.description_tc || '', en: d.description_en || ''} : null; }).catch(() => { gmbDescCache.delete(id); return null; }));
  return gmbDescCache.get(id);
}
// 行路轉綫但當同一程收費嘅港鐵站
const PAIR = {CEN: 'HOK', HOK: 'CEN', TST: 'ETS', ETS: 'TST'};
export const sameFareZone = (a, b) => a === b || PAIR[a] === b;
export const isMtrStation = id => (S.IDX.get(id) || []).some(e => e.co === 'mtr');
export const fareAt = (r, seq) => { const f = r.fares?.[seq]; return f != null && f !== '' ? +f : null; };
// 巴士、小巴、渡輪、電車按車費類別調整：長者及合資格殘疾人士「兩蚊兩折」（A／NA 機場巴除外），學生冇優惠
export function adjustFare(f, co, route){
  if (f == null || S.set.fareType !== 'elderly') return f;
  return /^(?:A|NA)\d/.test(String(route || '').toUpperCase()) ? f : joyFare(f);
}
export const railFare = (co, a, b) => (co === 'mtr' ? mtrFare : lrtFare)(a, b, S.set.fareType || 'adult');
// 一程車嘅八達通車費：港鐵、輕鐵按上落車站計，巴士小巴按上車站分段收費，再按車費類別調整
export function legFare(r, co, bseq, aseq){
  const st = r.stops[co] || [];
  if (co === 'mtr' && r.route === 'AEL') return null;     // 機場快綫另有票價，開放數據冇：寧願唔講，唔好當普通港鐵計
  if (co === 'mtr' || co === 'lightRail') return aseq == null ? null : railFare(co, st[bseq], st[aseq]);
  return adjustFare(fareAt(r, bseq), co, r.route);
}
export {mtrFare, lrtFare};
export const money = v => v == null ? '' : '$' + (Math.round(v * 10) / 10).toFixed(1).replace(/\B(?=(\d{3})+\.)/, ',');

/* ---------- 雜項 ---------- */
// act：[掣名, 做乜]，例如「還原」
export function toast(msg, ms = 3200, act){
  const t = $('toast'); if (!t) return;
  t.textContent = msg; t.classList.toggle('act', !!act);
  if (act) { const b = document.createElement('button'); b.type = 'button'; b.textContent = act[0]; b.onclick = () => { t.classList.remove('on', 'act'); act[1](); }; t.append(b); }
  t.classList.add('on');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on', 'act'), ms);
}
export function speak(text){
  try {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = S.set.lang === 'en' ? 'en-GB' : 'zh-HK';
    const v = speechSynthesis.getVoices().find(v => v.lang.replace('_', '-').toLowerCase() === u.lang.toLowerCase());
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  } catch {}
}
// 提示聲：手機要開聲。要喺撳掣嗰陣先開到聲音，所以開始倒數時先 prime 一次
let ac = null;
export const primeSound = () => { try { ac ||= new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch {} };
export const sound = {alt: null};           // 鎖屏倒數開住嗰陣，由佢出聲（AudioContext 鎖咗機會停）
export function chime(){
  try {
    if (sound.alt?.() || !ac) return;
    [0, .22, .44].forEach((d, i) => { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + d; o.frequency.value = [880, 1175, 1568][i]; g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.5, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .2); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .21); });
  } catch {}
}
export async function notify(title, body, tag = 'hkgo-trip'){
  try { navigator.vibrate?.([300, 120, 300]); } catch {}
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg) reg.showNotification(title, {body, icon: 'icon-192.png', tag, renotify: true});
    else new Notification(title, {body, icon: 'icon-192.png'});
  } catch {}
}
export const icon = {
  walk: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="13" cy="4" r="2" fill="currentColor"/><path d="M10 22l2-7 3 3v6M8 12l2-4 4 1 2 4 3 1M10 8l-2 6" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  star: on => `<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 6 6.5.7-4.9 4.4 1.4 6.4L12 17l-5.8 3.3 1.4-6.4-4.9-4.4 6.5-.7z" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
  arrow: deg => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${Math.round(deg)}deg)"><path d="M12 3l6 9h-4v9h-4v-9H6z" fill="currentColor"/></svg>`,
  up: '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20V5M5.500 11.500 12 5l6.500 6.500" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pen: '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4.500L16 4.500 19.500 8 8.500 19z" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>',
  down: '<svg class="chev" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9l7 7 7-7" stroke="currentColor" stroke-width="2.4" fill="none"/></svg>',
  people: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.500" stroke="currentColor" stroke-width="2" fill="none"/><path d="M3 20c.6-3.600 2.800-5.500 6-5.500s5.400 1.900 6 5.500M15.500 4.800a3.500 3.500 0 0 1 0 6.400M17.500 14.900c2 .7 3.200 2.400 3.500 5.100" stroke="currentColor" stroke-width="2" fill="none"/></svg>',
  gear: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M19 7h1M4 17h1M11 17h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="16" cy="7" r="2.600" stroke="currentColor" stroke-width="2" fill="none"/><circle cx="8" cy="17" r="2.600" stroke="currentColor" stroke-width="2" fill="none"/></svg>',
  chart: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16M7 16v-5M12 16V6M17 16v-8" stroke="currentColor" stroke-width="2.400" fill="none"/></svg>',
  back: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4l-8 8 8 8" stroke="currentColor" stroke-width="2.6" fill="none"/></svg>',
  door: '<svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V3h9v18M14 12h7m-3-3 3 3-3 3" stroke="currentColor" stroke-width="2.2" fill="none"/><circle cx="11" cy="12" r="1.3" fill="currentColor"/></svg>',
  list: '<svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13" stroke="currentColor" stroke-width="2.2"/><circle cx="4" cy="6" r="1.6" fill="currentColor"/><circle cx="4" cy="12" r="1.6" fill="currentColor"/><circle cx="4" cy="18" r="1.6" fill="currentColor"/></svg>',
  x: '<svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" stroke="currentColor" stroke-width="2.4"/></svg>',
  speak: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8a5 5 0 0 1 0 8M18.5 5.5a8.5 8.5 0 0 1 0 13" stroke="currentColor" stroke-width="2" fill="none"/></svg>',
  bus: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="15" rx="2" stroke="currentColor" stroke-width="2" fill="none"/><path d="M4 11h16M7 21v-3M17 21v-3" stroke="currentColor" stroke-width="2"/><circle cx="8" cy="14.5" r="1.2" fill="currentColor"/><circle cx="16" cy="14.5" r="1.2" fill="currentColor"/></svg>',
  pin: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-7.2 7-12.5A7 7 0 0 0 5 9.5C5 14.8 12 22 12 22z" fill="currentColor"/><circle cx="12" cy="9.5" r="2.6" fill="var(--sf)"/></svg>',
  gps: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="2.4" fill="none"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4" stroke="currentColor" stroke-width="2.4"/></svg>',
  swap: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16m0 0-4-4m4 4 4-4M17 20V4m0 0-4 4m4-4 4 4" stroke="currentColor" stroke-width="2.2" fill="none"/></svg>',
  sun: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1" stroke="currentColor" stroke-width="2"/></svg>',
  moon: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>',
  lock: '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2.500" width="12" height="19" rx="2.500" stroke="currentColor" stroke-width="2" fill="none"/><path d="M9.500 8h5M9.500 11.500h5" stroke="currentColor" stroke-width="2"/></svg>',
  bell: '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>',
  lift: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="2.5" width="14" height="19" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 9l3-3 3 3M9 15l3 3 3-3" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>',
  landmark: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>',
  rail: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5 11h14M8 21l2-4M16 21l-2-4" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="14" r="1" fill="currentColor"/><circle cx="15" cy="14" r="1" fill="currentColor"/></svg>',
  clock: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="2" fill="none"/><path d="M12 7.5V12l3 2" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>',
  share: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="2.6" fill="currentColor"/><circle cx="6" cy="12" r="2.6" fill="currentColor"/><circle cx="18" cy="19" r="2.6" fill="currentColor"/><path d="M8.3 10.8l7.4-4.2M8.3 13.2l7.4 4.2" stroke="currentColor" stroke-width="2"/></svg>',
  home: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>',
  work: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>',
  place: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s6.500-6.300 6.500-11.300a6.500 6.500 0 0 0-13 0C5.500 14.700 12 21 12 21z" stroke="currentColor" stroke-width="2" fill="none"/><circle cx="12" cy="9.700" r="2.200" fill="currentColor"/></svg>',
  chev: '<svg class="chev" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  search: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5" stroke="currentColor" stroke-width="2.4" fill="none"/><path d="m15 15 6 6" stroke="currentColor" stroke-width="2.4"/></svg>'
};
