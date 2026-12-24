// 港住走 · 我的：常用地點、收藏路線、設定（「幾時出門」喺 home.js）
import {S, $, esc, store, L, nm, liftTime, isLiftPeak, APP_VER, mins, hhmm, flaps, dayIdx, tilesFor, routeTiles, lineTiles, lrtTiles, lineName, stopName, reachMin, stopLoc, dist, coTag, icon, saveSettings, clearData, refreshDb, onCellular, toast, applyTextSize, applyTheme} from './core.js';
import {cycle, etaFor, mtrBoard, lrtBoard} from './eta.js';
import {on, holding, emit, places, placeName, placeList, savePlaces, favs, toggleFav, openSheet, closeSheet, openPage, back, attachPicker} from './ui.js';
import {planTo} from './plan.js';
import {openRoute} from './route.js';
import {learned, describe, clearHabits, scheduleHabitNotifs} from './habit.js';
import {openReport, reportLine} from './report.js';
import {openMeet, meetLine} from './meet.js';
import {openLast} from './lastcall.js';
import {pushAvail, pushOn, pushEnable, pushDisable} from './push.js';
import {PUSH_URL} from './push-config.js';
import {accountHtml, onAccountClick, mountGoogleBtn} from './account.js';
// iPhone／iPad 喺 Safari 分頁開（未加到主畫面）：冇 Notification，要加到主畫面先用到通知
const IOS_TAB = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const PUSH_WANTED = !!PUSH_URL;
let confirmCell = false, favEta = new Map(), favAt = 0, favSort = store.get('favSort', 'near');
const placeByKey = k => k === 'home' ? places.home : k === 'work' ? places.work : k?.startsWith('c') ? (places.custom || [])[+k.slice(1)] : null;
export function initSaved(){
  $('v-saved').innerHTML = `<div class="wrap"><div>
    <h2 class="sec">${L('常用地點', 'Places')}</h2><div id="plc" class="plc"></div>
    <div class="plc tools" id="tools"></div></div>
    <div>    <div class="sec-h"><h2 class="sec">${L('常用路線', 'Pinned routes')}</h2><div class="seg sm" id="favSortSeg" role="group" aria-label="${L('常用路線排序', 'Sort pinned routes')}"><button type="button" data-a="favSort" data-v="near" aria-pressed="${favSort === 'near'}">${L('最近你', 'Nearest')}</button><button type="button" data-a="favSort" data-v="recent" aria-pressed="${favSort !== 'near'}">${L('最近加入', 'Recent')}</button></div></div><div id="favl" class="favs"></div>
    <div id="setGo" class="plc"></div></div></div>`;
  $('v-saved').addEventListener('click', onClick);
  $('v-saved').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.fav-row[data-fid]')) { e.preventDefault(); onClick(e); } });
  on('account', () => { drawAcct(); drawTools(); });
  on('tab', t => { if (t === 'saved') draw(true); });
  on('here', () => { if (!$('v-saved').hidden && favSort === 'near' && favs.size) drawFavs(); });
  on('places', () => { draw(); drawSettings(); }); on('meet', drawTools);
  on('favs', () => { favAt = 0; if (!$('v-saved').hidden) draw(true); });
  on('theme', drawSettings);
  scheduleHabitNotifs();
  setInterval(() => { if (!$('v-saved').hidden && !document.hidden) draw(); }, 20000);
}
const drawAcct = () => { if ($('acct')) { $('acct').innerHTML = accountHtml(); mountGoogleBtn(); } };
export function openSettings(){
  const pg = openPage('sub');
  pg.innerHTML = `<header class="pg-h stuck"><button class="round" data-back type="button" aria-label="${L('返回', 'Back')}">${icon.back}</button><b>${L('設定', 'Settings')}</b></header>
    <div class="wrap narrow"><div id="acct"></div><div id="setl" class="setl"></div></div>`;
  pg.addEventListener('click', e => { if (e.target.closest('[data-back]')) back(); else if (!onAccountClick(e)) onClick(e); });
  // 樓層：打完先儲（支援屋企、公司／學校及自訂地點）
  pg.addEventListener('change', e => {
    const k = e.target.dataset?.floor, p = placeByKey(k); if (!p) return;
    const v = e.target.value.trim(); p.floor = v === '' ? null : Math.max(0, Math.min(120, Math.round(+v)));
    if (v === '') delete p.lift;
    savePlaces(); toast(L('已儲存樓層', 'Floor saved'));
  });
  drawAcct(); drawSettings();
}
async function draw(){
  if (holding(draw)) return;
  drawTools(); drawPlaces();
  await drawFavs();
}
function drawTools(){
  const row = (a, ic, t, s) => `<button class="tool-r" type="button" data-a="${a}"><span class="plc-i">${ic}</span><span class="plc-t"><b>${t}</b><small>${esc(s)}</small></span>${icon.chev}</button>`;
  $('tools').innerHTML = row('meet', icon.people, L('約人', 'Meet up'), meetLine()) + row('last', icon.moon, L('散水時間', 'Last call'), L('今晚最遲幾點走，先有車返屋企', 'The latest you can leave and still get home')) + row('report', icon.chart, L('每月報告', 'Monthly report'), reportLine());
  $('setGo').innerHTML = row('settings', icon.gear, L('設定', 'Settings'), L('登入、字體大小、深淺色、步速、樓層、車費', 'Sign in, text size, appearance, pace, floors, fares'));
}
function drawPlaces(){
  const row = (k, lab, p) => `<div class="plc-r"><span class="plc-i">${k === 'home' ? icon.home : k === 'work' ? icon.work : icon.place}</span><span class="plc-t"><b>${esc(p ? placeName(k, p) : lab)}</b><small>${p ? esc(p.label) : L('未設定', 'Not set')}</small></span>
    ${p ? `<button class="btn-d sm plc-go" data-a="go" data-k="${k}" type="button">${L('去呢度', 'Go')}</button>` : ''}<button class="btn-d sm${p ? ' plc-set' : ''}" data-a="${p ? 'edit' : 'set'}" data-k="${k}" type="button">${p ? L('更改', 'Change') : L('設定', 'Set')}</button>${p ? `<button class="btn-d sm plc-del" data-a="delPlace" data-k="${k}" type="button" aria-label="${esc(L('刪除 ', 'Remove ') + lab)}">${icon.x}</button>` : ''}</div>`;
  $('plc').innerHTML = row('home', L('屋企', 'Home'), places.home) + row('work', L('公司／學校', 'Work or School'), places.work)
    + (places.custom || []).map((c, i) => row('c' + i, c.label, c)).join('')
    + `<button class="btn-d sm addp" data-a="add" type="button">${L('加地點', 'Add place')}</button>`;
}
// 出門預留：自動（按樓層／地區密度／繁忙時間）或者手動固定分鐘
function doorRow(){
  const auto = S.set.doorMode !== 'manual';
  const fl = (k, lab) => {
    const p = placeByKey(k); if (!p) return '';
    const has = p.floor != null && p.floor !== '', lift = p.lift ?? (has ? +p.floor > 6 : null);
    const est = has ? liftTime(p.floor, p.lift, false) : null, estPk = has ? liftTime(p.floor, p.lift, true) : null;
    return `<div class="door-r"><b>${esc(lab)}</b>
      <label class="door-f"><input type="number" inputmode="numeric" min="0" max="120" data-floor="${k}" value="${has ? esc(p.floor) : ''}" placeholder="—" aria-label="${esc(lab + L(' 樓層', ' floor'))}"><span>${L('樓', '/F')}</span></label>
      <div class="seg sm">${[[true, '有𨋢', 'Lift'], [false, '冇𨋢', 'Stairs']].map(([v, zh, en]) => `<button type="button" data-a="lift" data-k="${k}" data-v="${v}" aria-pressed="${lift === v}" ${has ? '' : 'disabled'}>${L(zh, en)}</button>`).join('')}</div>
      <small class="door-e">${has ? (est.min === estPk.min ? L(`約 ${est.min} 分鐘`, `~${est.min} min`) : L(`平時 ${est.min} 分鐘 · 朝早繁忙 ${estPk.min} 分鐘`, `${est.min} min · rush ${estPk.min} min`)) : L('填樓層就計得準啲', 'Add your floor for accuracy')}</small></div>`;
  };
  const customFl = (places.custom || []).map((c, i) => fl('c' + i, placeName('c' + i, c))).join('');
  const anyPlace = !!(places.home || places.work || (places.custom && places.custom.length));
  return `<div class="set-r door"><span>${L('落樓時間', 'Time to get downstairs')}<small class="set-s">${auto
      ? L('喺屋企、公司或者其他常用地點，先會加落樓時間；喺街就唔加。填埋樓層會準啲。', 'Added only when you’re at a saved place, not on the street. Add your floor for accuracy.')
      : L('由屋企、公司或者其他常用地點出發，固定加呢個時間；喺街就唔加。', 'Fixed time added when leaving a saved place, not on the street.')}</small></span>
    <div class="seg">${[['auto', '自動', 'Auto'], ['manual', '手動', 'Fixed']].map(([v, zh, en]) => `<button type="button" data-a="doorMode" data-v="${v}" aria-pressed="${(S.set.doorMode || 'auto') === v}">${L(zh, en)}</button>`).join('')}</div>
    ${auto ? (anyPlace ? fl('home', placeName('home', places.home)) + fl('work', placeName('work', places.work)) + customFl : `<p class="door-n">${L('喺「我的」設定常用地點，就可以填樓層。', 'Set places under Me to add floors.')}</p>`)
      : `<div class="seg">${[0, 2, 3, 5, 8].map(v => `<button type="button" data-a="door" data-v="${v}" aria-pressed="${(S.set.door ?? 3) === v}">${v ? v + L(' 分', ' min') : L('唔使', 'None')}</button>`).join('')}</div>`}
    ${auto && isLiftPeak() ? `<small class="door-n">${L('而家係平日朝早繁忙時間，等𨋢會計多啲。', 'It’s weekday rush hour now. Lift waits are longer.')}</small>` : ''}</div>`;
}
function drawSettings(){
  // 用家打緊字（例如樓層）：唔好重畫，否則每 20 秒自動更新會清走打咗一半嘅字
  if (!$('setl') || holding(drawSettings)) return;
  const ae = document.activeElement;
  if (ae && ae.tagName === 'INPUT' && $('setl')?.contains(ae)) return;
  const sp = [[60, '慢', 'Slow'], [75, '正常', 'Normal'], [90, '快', 'Fast']];
  const ft = [['adult', '成人', 'Adult'], ['student', '學生', 'Student'], ['elderly', '$2 長者', '$2 JoyYou']];
  const advOpen = !!$('setl').querySelector('.adv-set')?.open;      // 重畫唔會收埋返
  $('setl').innerHTML = `
    <div class="set-r"><span>${L('字體大小', 'Text size')}<small class="set-s">${L('長者或者睇唔清可以揀大字', 'Larger text for easier reading')}</small></span><div class="seg">${[['normal', '標準', 'Normal'], ['large', '大', 'Large'], ['xl', '特大', 'X-Large']].map(([v, zh, en]) => `<button type="button" data-a="text" data-v="${v}" aria-pressed="${S.set.text === v}">${L(zh, en)}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('語言', 'Language')}</span><div class="seg">${[['zh', '中文'], ['en', 'English']].map(([k, t]) => `<button type="button" data-a="lang" data-v="${k}" aria-pressed="${S.set.lang === k}">${t}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('深淺色', 'Appearance')}</span><div class="seg">${[['auto', '跟手機', 'Auto'], ['light', '淺色', 'Light'], ['dark', '深色', 'Dark']].map(([v, zh, en]) => `<button type="button" data-a="theme" data-v="${v}" aria-pressed="${(S.set.theme || 'auto') === v}">${L(zh, en)}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('車費類別', 'Fare type')}<small class="set-s">${L('影響路線車費同「最平」排序（學生＝港鐵約半價；$2＝長者／樂悠咭優惠）', 'Applies to route fares & Cheapest sort (Student = ~50% off MTR; $2 = JoyYou)')}</small></span><div class="seg">${ft.map(([v, zh, en]) => `<button type="button" data-a="fareType" data-v="${v}" aria-pressed="${(S.set.fareType || 'adult') === v}">${L(zh, en)}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('步速（計出門時間用）', 'Walking pace')}</span><div class="seg">${sp.map(([v, zh, en]) => `<button type="button" data-a="walk" data-v="${v}" aria-pressed="${S.set.walk === v}">${L(zh, en)}</button>`).join('')}</div></div>
    ${doorRow()}
    <div class="set-r"><span>${L('出門同落車通知', 'Leave & alight alerts')}</span><button class="btn-d sm" data-a="notif" type="button">${'Notification' in window ? (Notification.permission === 'granted' ? L('已開啟', 'On') : L('開啟', 'Turn on')) : (IOS_TAB ? L('要先加到主畫面', 'Add to Home Screen first') : L('唔支援', 'Unsupported'))}</button></div>
    ${pushAvail() || (PUSH_WANTED && IOS_TAB) ? `<div class="set-r"><span>${L('背景通知（熄咗 app 都收到）', 'Background alerts (app closed)')}<small class="set-s">${L('出門時間、約會，同你常用路線出事。開咗會將路線名同提示時間交俾通知伺服器，唔會送出你嘅位置。', 'Leave times, meet-ups and problems on your routes. Turning this on sends route names and alert times to the alert server, never your location.')}</small></span><button class="btn-d sm" data-a="push" type="button">${pushAvail() ? pushOn() ? L('關閉', 'Turn off') : L('開啟', 'Turn on') : L('要先加到主畫面', 'Add to Home Screen first')}</button></div>` : ''}
    <details class="adv-set"${advOpen ? ' open' : ''}><summary>${L('進階設定', 'Advanced')}${icon.down}</summary>
    <div class="set-r"><span>${L('自動學識通勤習慣', 'Learn my commute')}<small class="set-s">${L('用出門倒數 3 日或以上，就會喺平時出門前自動出建議。未登入時只存喺呢部機；登入後會隨帳戶同步。', 'After 3+ days of countdowns, suggests your usual trip automatically. Stored locally when signed out; syncs with your account when signed in.')}</small>${learned().map(g => `<small class="set-s habit-l">· ${esc(describe(g))}</small>`).join('')}</span><div class="sh-inline"><div class="seg">${[['on', '開', 'On'], ['off', '關', 'Off']].map(([v, zh, en]) => `<button type="button" data-a="learn" data-v="${v}" aria-pressed="${S.set.learn === v}">${L(zh, en)}</button>`).join('')}</div><button class="btn-d sm" data-a="forget" type="button">${L('清除紀錄', 'Clear')}</button></div></div>
    <div class="set-r"><span>${L('螢幕常亮（出門倒數時）', 'Keep screen on (countdown)')}<small class="set-s">${('getBattery' in navigator ? L('等車同搭車先開，電量低過 20% 自動停', 'Only while waiting or riding; pauses under 20% battery') : L('等車同搭車先開；呢部機睇唔到電量，電量低記得自己熄', 'Only while waiting or riding; this device can’t report battery, so turn it off when low'))}</small></span><div class="seg">${[['auto', '自動', 'Auto'], ['off', '關', 'Off']].map(([v, zh, en]) => `<button type="button" data-a="awake" data-v="${v}" aria-pressed="${S.set.awake === v}">${L(zh, en)}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('自動更新路線資料（約 2 MB）', 'Auto-update route data (~2 MB)')}<small class="set-s">${L('上次更新：', 'Last updated: ')}${store.get('dbTime', 0) ? new Date(store.get('dbTime', 0)).toLocaleDateString('zh-HK', {timeZone: 'Asia/Hong_Kong'}) + ' ' + hhmm(store.get('dbTime', 0)) : '—'}${S.set.data === 'wifi' && !('connection' in navigator) ? L(' · 呢部機分唔到 Wi-Fi，所以唔會自動更新；用緊 Wi-Fi 時撳「而家更新」', ' · this device can’t tell Wi-Fi apart, so no auto-update; tap “Update now” on Wi-Fi') : ''}</small></span><div class="seg">${[['auto', '每日', 'Daily'], ['wifi', '只限 Wi-Fi', 'Wi-Fi only'], ['manual', '手動', 'Manual']].filter(([v]) => v !== 'wifi' || 'connection' in navigator || S.set.data === 'wifi').map(([v, zh, en]) => `<button type="button" data-a="data" data-v="${v}" aria-pressed="${S.set.data === v}">${L(zh, en)}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('App 版本', 'App version')}<small class="set-s">${L(`而家用緊第 ${APP_VER} 版`, `You’re on v${APP_VER}`)}</small></span><button class="btn-d sm" data-a="ver" type="button">${L('檢查更新', 'Check for update')}</button></div>
    <div class="set-r"><span>${L('路線資料', 'Route data')}</span><div class="sh-inline"><button class="btn-d sm" data-a="upd" type="button">${L('而家更新', 'Update now')}</button><button class="btn-d sm" data-a="clear" type="button">${L('重新下載', 'Download again')}</button></div></div>
    </details>
    <p class="hint">${L('裝喺主畫面用效果最好：iPhone 用 Safari 撳「分享」→「加至主畫面」。通知、落車提示同螢幕常亮，只喺 app 開住嗰陣有效。', 'Best installed: in Safari tap Share → Add to Home Screen. Alerts and keep-awake work while the app is open.')} ${L('iPhone 鎖咗機唔會響提示，可以喺倒數畫面撳「加入行事曆提醒」。', 'iPhone won’t alert while locked. Use “Add calendar alarms” on the countdown.')}</p>`;
}
async function togglePush(b){
  if (!pushAvail()) { toast(L('iPhone 要喺 Safari 撳「分享」再撳「加至主畫面」，由主畫面開先用得', 'On iPhone: Safari Share, then Add to Home Screen, and open it from there'), 5000); return; }
  b.disabled = true;
  try {
    if (pushOn()) { await pushDisable(); toast(L('已關閉背景通知', 'Background alerts off')); }
    else toast(await pushEnable() === 'ok' ? L('已開啟背景通知', 'Background alerts on') : L('你未准許通知，要喺系統設定開返', 'Notifications are blocked. Allow them in system settings'), 4500);
  } catch { toast(L('開啟唔到，遲啲再試', 'Could not turn on. Try again later')); }
  drawSettings();
}
// 一鍵回程：同一條路線、相反方向，喺同一個地方附近嘅車站（例如返工搭 1A 去尖沙咀，回程就係 1A 返嚟嗰邊）
function reverseOf(d){
  const r = S.DB.routeList[d.key], here = S.DB.stopList[d.stop]?.location;
  if (!r || !here) return null;
  let best = null;
  for (const [k, x] of Object.entries(S.DB.routeList)) {
    if (k === d.key || x.route !== r.route || !x.stops[d.co] || nm(x.dest) === nm(r.dest)) continue;
    if (x.orig?.zh !== r.dest?.zh && x.dest?.zh !== r.orig?.zh) continue;
    for (const id of x.stops[d.co]) { const p = S.DB.stopList[id]?.location; if (!p) continue; const m = dist(p, here); if (m < 400 && (!best || m < best.m)) best = {key: k, stop: id, m}; }
  }
  return best;
}
function favStopId(d){ return d.kind === 'mtr' ? d.sta : d.stop; }
function favDist(d){
  if (!S.here) return Infinity;
  const p = stopLoc(favStopId(d));
  return p ? dist(S.here, p) : Infinity;
}
function findFavRouteKey(d){
  if (d.kind === 'bus') return d.key;
  const sid = favStopId(d);
  for (const e of S.IDX.get(sid) || []) {
    const r = S.DB.routeList[e.key], st = r?.stops?.[e.co] || [];
    if (e.seq >= st.length - 1) continue;
    if (d.kind === 'mtr' && e.co === 'mtr' && r.route === d.line) {
      if (d.dest) { if (st.slice(e.seq + 1).includes(d.dest)) return e.key; continue; }
      if (d.dir && !(r.bound?.mtr || '').startsWith(d.dir === 'UP' ? 'U' : 'D')) continue;
      return e.key;
    }
    if (d.kind === 'lrt' && e.co === 'lightRail' && r.route.replace('*', '') === String(d.route).replace('*', '')) {
      if (!d.dest || r.dest?.zh === d.dest.zh) return e.key;
    }
  }
  return null;
}
const fmtDist = m => !isFinite(m) ? '' : m < 1000 ? `${Math.round(m)}${L(' 米', ' m')}` : `${(m / 1000).toFixed(1)} km`;
async function drawFavs(){
  const el = $('favl'), seg = $('favSortSeg');
  if (seg) {
    seg.hidden = favs.size < 2;
    for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.v === favSort));
  }
  if (!favs.size) { el.innerHTML = `<p class="hint">${L('喺首頁或者路線頁撳星星，常用路線就會喺度出現，隨時睇到幾時到站。', 'Tap the star on Today or a route page to pin it here.')}</p>`; return; }
  await loadFavEta();
  if (holding(drawFavs)) return;
  el.innerHTML = favRows();
}
const favAsk = new Set();                              // 已經問緊嘅路線
const favErr = new Set();                              // 攞唔到資料：保留上次班次，唔好寫成「暫無班次」
let favJob = null;                                    // 首頁同「我的」共用：後嚟嗰個等埋，唔好停喺「載入中」
export async function loadFavEta(){
  if (Date.now() - favAt > 25000 || [...favs.keys()].some(id => !favEta.has(id) && !favErr.has(id) && !favAsk.has(id))) {
    favAt = Date.now(); for (const id of favs.keys()) favAsk.add(id);
    const memo = cycle();
    favJob = Promise.all([...favs].map(async ([id, d]) => {
      try {
        if (d.kind === 'bus') {
          const srcs = Array.isArray(d.srcs) && d.srcs.length ? d.srcs : [{co: d.co, stop: d.stop, seq: d.seq, key: d.key}];
          const res = await Promise.all(srcs.map(s => { const r = S.DB.routeList[s.key || d.key]; return r ? etaFor(memo, s.co, r, s.stop, s.seq) : {list: []}; }));
          if (res.length && res.every(x => x.err)) throw 0;
          favEta.set(id, res.flatMap(x => x.list).sort((a, b) => a.t - b.t).filter((e, i, a) => !i || e.t - a[i - 1].t > 45000));
        }
        else if (d.kind === 'mtr') { const rows = await mtrBoard(memo, d.sta, [d.line]); favEta.set(id, rows.find(x => x.dir === d.dir && x.dest === d.dest)?.etas || []); }
        else if (d.kind === 'lrt') { const rows = await lrtBoard(memo, d.stop); favEta.set(id, rows.find(x => x.route === d.route && x.dest?.zh === d.dest?.zh)?.etas || []); }
        favErr.delete(id);
      } catch { favErr.add(id); }
    }));
  }
  await favJob;
}
// limit：首頁只要最近幾條，唔使取消掣同回程掣
export function favRows(limit){
  const entries = [...favs].filter(([, d]) => d && typeof d === 'object');
  if ((limit || favSort === 'near') && S.here) entries.sort((a, b) => favDist(a[1]) - favDist(b[1]) || (b[1].at || 0) - (a[1].at || 0));
  else entries.sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  return entries.slice(0, limit || 99).map(([id, d]) => {
    const r = d.kind === 'bus' ? S.DB.routeList[d.key] : null;
    const tiles = d.kind === 'mtr' ? lineTiles(d.line) : d.kind === 'lrt' ? lrtTiles(d.route) : tilesFor(r);
    const title = d.kind === 'mtr' ? stopName(d.dest) : nm(d.kind === 'lrt' ? d.dest : r?.dest);
    const dm = fmtDist(favDist(d));
    const sub = (d.kind === 'mtr' ? lineName(d.line) + ' · ' + stopName(d.sta) : stopName(d.stop)) + (dm ? ' · ' + dm : '');
    const all = (favEta.get(id) || []).filter(e => mins(e.t) >= 0), far = favDist(d);
    // 同附近車站一致：行得到嘅站，大字係趕得切嗰班，趕唔切嘅縮細劃線
    const need = S.here && far < 1500 ? reachMin(far) : 0, okI = all.findIndex(e => mins(e.t) >= need), i0 = Math.max(0, okI), l = all.slice(i0);
    const miss = i0 ? `<s class="miss" aria-label="${L('趕唔切嘅班次', 'Too soon to catch')}">${mins(all[i0 - 1].t) <= 0 ? L('即將', 'Now') : mins(all[i0 - 1].t)}</s>` : '';
    const rev = !limit && d.kind === 'bus' && reverseOf(d) ? `<button class="rev" type="button" data-a="rev" data-fid="${esc(id)}" aria-label="${L('睇回程', 'Return trip')}">${L('睇回程', 'Return trip')}</button>` : '';
    return `<div class="row fav-row${limit ? ' ns' : ''}" data-fid="${esc(id)}" role="button" tabindex="0" aria-label="${esc((d.kind === 'mtr' ? lineName(d.line) : d.route || r?.route || '') + ' ' + L('往', 'to') + ' ' + title + (l[0] ? '，' + (mins(l[0].t) <= 0 ? L('即將到站', 'arriving now') : mins(l[0].t) >= 60 ? hhmm(l[0].t) : L(`${mins(l[0].t)} 分鐘後到`, `in ${mins(l[0].t)} minutes`)) : ''))}">${tiles}<div class="dst"><b>${esc(title)}</b><small>${esc(sub)}</small>${rev}</div>
      <div class="eta">${l.length ? `<div class="big${l[0].sched ? ' sched' : ''}${okI < 0 ? ' gone' : ''}">${miss}${flaps(mins(l[0].t) <= 0 ? L('即將', 'Now') : mins(l[0].t) >= 60 ? hhmm(l[0].t) : String(mins(l[0].t)), 'fv' + id)}${mins(l[0].t) > 0 && mins(l[0].t) < 60 ? `<span class="u">${L('分', 'min')}</span>` : ''}</div>${l[1] ? `<small>${L('之後 ', 'then ')}${mins(l[1].t) >= 60 ? hhmm(l[1].t) : mins(l[1].t) + L(' 分', ' min')}</small>` : ''}` : `<span class="none">${favErr.has(id) ? L('暫時攞唔到資料', 'Unavailable') : favEta.has(id) ? L('暫無班次', 'No service') : L('載入中…', 'Loading…')}</span>`}</div>
      ${limit ? '' : `<button class="star" type="button" data-unfav="${esc(id)}" aria-pressed="true" aria-label="${L('取消常用', 'Unpin')}">${icon.star(true)}</button>`}</div>`;
  }).join('');
}
export const setPlace = (k, p) => { const old = placeByKey(k) || {}, v = {lat: p.lat, lng: p.lng, label: p.label}; if (old.name) v.name = old.name; if (old.ord != null) v.ord = old.ord; if (k === 'home') places.home = v; else if (k === 'work') places.work = v; else places.custom[+k.slice(1)] = v; savePlaces(); };
export function pickPlace(title, done0){
  const done = p => closeSheet(() => done0(p));                // 等面板真係關咗先繼續
  openSheet(`<h2 class="sh-title">${esc(title)}</h2><div class="search">${icon.search}<input id="pp" type="search" autocomplete="off" placeholder="${L('搜尋地方、大廈或者車站', 'Search a place, building or stop')}"><div class="results" id="ppR"></div></div>
    ${S.here ? `<button class="btn-d big kb-hide" id="ppHere" type="button">${icon.gps}<span>${L('用而家嘅位置', 'Use current location')}</span></button>` : ''}`, card => {
    attachPicker(card.querySelector('#pp'), card.querySelector('#ppR'), p => done(p), {places: true, saved: true});
    card.querySelector('#ppHere')?.addEventListener('click', () => { done({lat: S.here.lat, lng: S.here.lng, label: S.here.mode === 'gps' ? L('我嘅位置', 'My location') : S.here.label}); });
    setTimeout(() => card.querySelector('#pp').focus(), 80);
  });
}
/* ---------- 自訂目的地：改名、改地點、排次序、刪除（首頁上面嗰排同「我的」共用） ---------- */
function removePlace(k, then){
  const old = placeByKey(k); if (!old) return;
  if (k === 'home') places.home = null; else if (k === 'work') places.work = null; else places.custom.splice(+k.slice(1), 1);
  savePlaces(); then?.();
  toast(L('已刪除地點', 'Place removed'), 7000, [L('還原', 'Undo'), () => {
    if (k === 'home') places.home = old; else if (k === 'work') places.work = old; else places.custom.splice(+k.slice(1), 0, old);
    savePlaces(); if (document.getElementById('peList')) editPlaces();
  }]);
}
// 加完即刻俾你改名：地址通常太長，唔啱做掣名
function addPlace(p){
  places.custom = [...(places.custom || []), {lat: p.lat, lng: p.lng, label: p.label, ord: 1 + Math.max(1, ...placeList().map(x => x[3]))}];
  savePlaces(); editPlace('c' + (places.custom.length - 1), true);
}
export function editPlaces(){
  const l = placeList(), ic = k => k === 'home' ? icon.home : k === 'work' ? icon.work : icon.place;
  openSheet(`<h2 class="sh-title">${L('自訂目的地', 'Edit places')}</h2><p class="hint">${L('首頁上面嗰排跟呢個次序。撳個名就可以改名、改地點或者刪除。', 'The row on Home follows this order. Tap a place to rename, move or remove it.')}</p>
    <div class="pe" id="peList">${l.map(([k, n, p], i) => `<div class="pe-r"><button class="pe-m" type="button" data-ed="${k}"><span class="plc-i">${ic(k)}</span><span class="plc-t"><b>${esc(n)}</b>${n === p.label ? '' : `<small>${esc(p.label)}</small>`}</span></button>${i ? `<button class="round" type="button" data-up="${k}" aria-label="${esc(L(`將${n}移前`, `Move ${n} earlier`))}">${icon.up}</button>` : ''}</div>`).join('')}</div>
    <div class="links">${places.home ? '' : `<button class="lk" type="button" data-new="home">${L('設定屋企', 'Set Home')}${icon.chev}</button>`}${places.work ? '' : `<button class="lk" type="button" data-new="work">${L('設定公司／學校', 'Set Work or School')}${icon.chev}</button>`}<button class="lk" type="button" data-new="add">${L('加地點', 'Add place')}${icon.chev}</button></div>`, card => {
    card.onclick = e => {
      const b = e.target.closest('[data-ed],[data-up],[data-new]'); if (!b) return;
      if (b.dataset.ed) editPlace(b.dataset.ed);
      else if (b.dataset.up) {
        const o = placeList(), i = o.findIndex(x => x[0] === b.dataset.up); if (i < 1) return;
        [o[i - 1], o[i]] = [o[i], o[i - 1]]; o.forEach((x, n) => { x[2].ord = n; });
        savePlaces(); editPlaces();
      }
      else if (b.dataset.new === 'add') pickPlace(L('加地點', 'Add a place'), addPlace);
      else { const k = b.dataset.new; pickPlace(k === 'home' ? L('設定屋企', 'Set Home') : L('設定公司／學校', 'Set Work or School'), p => { setPlace(k, p); editPlaces(); }); }
    };
  });
}
function editPlace(k, fresh){
  const p = placeByKey(k); if (!p) return;
  const def = placeName(k, {label: p.label});
  openSheet(`<h2 class="sh-title">${fresh ? L('幫呢個地點改個名', 'Name this place') : L('更改地點', 'Edit place')}</h2>
    <label class="fld" for="peName">${L('名（顯示喺首頁）', 'Name (shown on Home)')}<input class="txt" id="peName" type="text" maxlength="12" autocomplete="off" enterkeyhint="done" value="${esc(p.name || (def.length <= 12 ? def : ''))}" placeholder="${esc(k[0] === 'c' ? L('例如：阿媽屋企、健身室', 'e.g. Mum’s, Gym') : def)}"></label>
    <div class="pe-a"><span class="plc-t"><small>${L('地點', 'Place')}</small><b>${esc(p.label)}</b></span><button class="lk" type="button" id="peLoc">${L('改地點', 'Change')}${icon.chev}</button></div>
    <div class="sh-btns"><button class="btn-y big" type="button" id="peOk">${L('儲存', 'Save')}</button><button class="lk pe-del" type="button" id="peDel">${L('刪除呢個地點', 'Remove this place')}</button></div>`, card => {
    const inp = card.querySelector('#peName');
    const keep = () => { const v = inp.value.trim(), q = placeByKey(k); if (!q) return; if (v && v !== def) q.name = v; else delete q.name; savePlaces(); };
    card.querySelector('#peOk').onclick = () => { keep(); editPlaces(); };
    inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); keep(); editPlaces(); } };
    card.querySelector('#peLoc').onclick = () => { keep(); pickPlace(L('改地點', 'Change place'), x => { setPlace(k, x); editPlace(k); }); };
    card.querySelector('#peDel').onclick = () => removePlace(k, editPlaces);
  });
}
export function openFav(fid){
  const d = favs.get(fid), rk = d && findFavRouteKey(d);
  if (rk) openRoute(rk, favStopId(d)); else toast(L('搵唔到呢條路線資料', 'Route details unavailable'));
}
function onClick(e){
  const b = e.target.closest('[data-a],[data-unfav],[data-fid]'); if (!b) return;
  // 打完樓層直接撳其他設定：iPhone 唔會自動離開輸入格，要幫手收，否則設定改咗但畫面唔變
  if (document.activeElement?.dataset?.floor != null) document.activeElement.blur();
  if (b.dataset.unfav) { e.stopPropagation(); toggleFav(b.dataset.unfav); return; }
  if (b.dataset.a === 'rev') { e.stopPropagation(); const d = favs.get(b.dataset.fid), x = d && reverseOf(d); if (x) openRoute(x.key, x.stop); else toast(L('搵唔到回程方向', 'No return direction found')); return; }
  if (b.dataset.fid && !b.dataset.a) { openFav(b.dataset.fid); return; }
  const a = b.dataset.a, k = b.dataset.k;
  const get = placeByKey;
  if (a === 'settings') openSettings();
  else if (a === 'meet') openMeet();
  else if (a === 'last') openLast();
  else if (a === 'report') openReport();
  else if (a === 'push') togglePush(b);
  else if (a === 'set') pickPlace(L('設定地點', 'Set place'), p => setPlace(k, p));
  else if (a === 'edit') editPlace(k);
  else if (a === 'theme') { S.set.theme = b.dataset.v; saveSettings(); applyTheme(); drawSettings(); }
  else if (a === 'delPlace') {
    removePlace(k);
  }
  else if (a === 'add') pickPlace(L('加常用地點', 'Add a place'), addPlace);
  else if (a === 'favSort') { favSort = b.dataset.v; store.set('favSort', favSort, true); drawFavs(); }
  else if (a === 'fareType') { S.set.fareType = b.dataset.v; saveSettings(); emit('fareType', b.dataset.v); drawSettings(); toast(L('已更新車費類別', 'Fare type updated')); }
  else if (a === 'go') { const p = get(k); if (p) planTo({...p}); }
  else if (a === 'lang') { if (S.set.lang === b.dataset.v) return; S.set.lang = b.dataset.v; saveSettings(); try { sessionStorage.setItem('hkgo:reopen', 'settings'); } catch {} location.reload(); }
  else if (a === 'walk') { S.set.walk = +b.dataset.v; saveSettings(); emit('places'); toast(L('已更新步速', 'Pace updated')); }
  else if (a === 'notif') { if ('Notification' in window) Notification.requestPermission().then(() => drawSettings()); else if (IOS_TAB) toast(L('iPhone 要喺 Safari 撳「分享」→「加至主畫面」，再由主畫面開先可以開通知', 'On iPhone: Safari Share → Add to Home Screen, then open from the Home Screen to enable alerts'), 5000); }
  else if (a === 'clear') { clearData().then(() => location.reload()); }
  else if (a === 'ver') { import('./app.js').then(m => m.checkUpdate(true)); }
  else if (a === 'doorMode') { S.set.doorMode = b.dataset.v; saveSettings(); emit('places'); }
  else if (a === 'lift') { const p = placeByKey(k); if (p) { p.lift = b.dataset.v === 'true'; savePlaces(); } }
  else if (a === 'door') { S.set.door = +b.dataset.v; saveSettings(); emit('places'); toast(L('已更新出門預留時間', 'Updated')); }
  else if (a === 'learn') { S.set.learn = b.dataset.v; saveSettings(); scheduleHabitNotifs(); emit('places'); }
  else if (a === 'forget') { clearHabits(); scheduleHabitNotifs(); emit('places'); toast(L('已清除通勤紀錄', 'Commute history cleared')); }
  else if (a === 'awake') { S.set.awake = b.dataset.v; saveSettings(); drawSettings(); }
  else if (a === 'text') { S.set.text = b.dataset.v; saveSettings(); applyTextSize(); drawSettings(); }
  else if (a === 'data') { S.set.data = b.dataset.v; saveSettings(); drawSettings(); }
  else if (a === 'upd') {
    if (onCellular() && !confirmCell) { confirmCell = true; toast(L('你似乎用緊流動數據，要用約 2 MB；再撳一次確認', 'You seem to be on mobile data (~2 MB). Tap again to confirm'), 4500); return; }
    b.disabled = true; b.textContent = L('更新緊…', 'Updating…');
    refreshDb(true).then(r => { toast(r === 'same' ? L('已經係最新', 'Already up to date') : L('已更新，下次開 app 生效', 'Updated. Takes effect next launch')); drawSettings(); }).catch(() => { toast(L('更新失敗，請檢查網絡', 'Update failed. Check connection')); drawSettings(); });
  }
}
