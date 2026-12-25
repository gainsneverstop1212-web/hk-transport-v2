// 港住走 · 開機
import {S, $, esc, store, L, toast, APP_VER, loadDb, addTram, buildIndex, saveSettings, now, syncClockNow, applyTextSize, applyTheme} from './core.js';
import {nightRailCheck} from './eta.js';
import {go, goBack, isTab, setHere, startGps, gpsOn, on, emit, placeList, oldPick} from './ui.js';
import {initHome} from './home.js';
import {initNearby} from './nearby.js';
import {initRoute} from './route.js';
import {initPlan} from './plan.js';
import {initSaved, openSettings} from './saved.js';
import {initNews} from './news.js';
import {openWall} from './wall.js';
import {initTrip} from './trip.js';
import {initWx} from './wx.js';
import {initAlerts, pushLines} from './alerts.js';
import {initMeet} from './meet.js';
import {initLast} from './lastcall.js';
import {loadExits} from './exits.js';
import {initPush} from './push.js';
import {dueCommute} from './habit.js';
import {initAccount} from './account.js';

const TABS = [
  ['near', '首頁', 'Today', '<path d="M4 11 12 4l8 7v9h-5.500v-6h-5v6H4z" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/>'],
  ['route', '路線', 'Routes', '<rect x="4" y="3" width="16" height="15" rx="2" stroke="currentColor" stroke-width="2" fill="none"/><path d="M4 11h16M7 21v-3M17 21v-3" stroke="currentColor" stroke-width="2"/>'],
  ['plan', '規劃', 'Plan', '<circle cx="6" cy="18" r="2.5" fill="currentColor"/><circle cx="18" cy="6" r="2.5" fill="currentColor"/><path d="M8 18h5a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h5" stroke="currentColor" stroke-width="2" fill="none"/>'],
  ['saved', '我的', 'Me', '<circle cx="12" cy="8" r="4" stroke="currentColor" stroke-width="2" fill="none"/><path d="M4.500 20.500c.8-4 3.600-6 7.500-6s6.700 2 7.500 6" stroke="currentColor" stroke-width="2" fill="none"/>']
];

function shell(){
  applyTextSize(); applyTheme();
  document.documentElement.lang = S.set.lang === 'en' ? 'en' : 'zh-HK';
  document.title = L('港住走 · 香港巴士港鐵出門倒數', 'Rushing HK · When to leave for your bus & MTR');
  $('foot').innerHTML = `<details><summary>${L('到站時間只供參考 · 資料來源', 'Times are for reference · Data sources')}</summary><p>${L('到站時間來自運輸署 DATA.GOV.HK 及各營辦商開放數據，只供參考。路線整合：<a href="https://github.com/hkbus/hk-bus-crawling" target="_blank" rel="noopener">HK Bus Crawling@2021</a>；地圖及地址：地政總署、政府地址查詢服務；商店及地標搜尋：© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 貢獻者（Photon）。塞車情況：運輸署主要幹道交通數據同行車時間顯示器。電車時間按時間表估；電車同紅色小巴暫時冇開放實時數據。',
    'Arrival times from the Transport Department (DATA.GOV.HK) and operators’ open data, for reference only. Route data: <a href="https://github.com/hkbus/hk-bus-crawling" target="_blank" rel="noopener">HK Bus Crawling@2021</a>; maps and addresses: Lands Department and the Address Lookup Service; shop and landmark search: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors (Photon). Traffic: Transport Department road speeds and journey time indicators. Tram times are timetable estimates; trams and red minibuses have no open real-time data.')}</p></details>`;
  $('tabs').setAttribute('aria-label', L('主選單', 'Main menu'));
  $('trip').setAttribute('aria-label', L('出門倒數', 'Leave countdown'));
  $('alertBar').setAttribute('aria-label', L('你嘅路線消息', 'Alerts for your routes'));
  if ($('bootH')) { $('bootH').textContent = L('正在準備全港路線資料', 'Preparing Hong Kong route data'); $('loadTxt').textContent = L('第一次開要下載約 2 MB；之後即開，路線資料會喺背景每日更新。', 'First launch downloads about 2 MB; after that it opens instantly and refreshes in the background daily.'); }
  $('langBtn').textContent = S.set.lang === 'en' ? '中' : 'EN';
  $('langBtn').setAttribute('aria-label', L('Switch to English', '轉做中文'));
  $('tabs').innerHTML = TABS.map(([k, zh, en, svg]) => `<button type="button" data-tab="${k}"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">${svg}</svg><span>${L(zh, en)}</span></button>`).join('') + '<span class="th" aria-hidden="true"></span>';
  $('tabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) go(b.dataset.tab); };
  const known = () => { $('langBtn').hidden = !!placeList().length; };      // 新用家先要即刻轉語言；之後喺「設定」改
  known(); on('places', known);
  $('langBtn').onclick = () => { S.set.lang = S.set.lang === 'en' ? 'zh' : 'en'; saveSettings(); location.reload(); };
  $('newsBtn').setAttribute('aria-label', L('交通消息', 'Traffic news'));
  let newsT = 0;                                      // 連撳兩下唔好開咗又即刻閂
  $('newsBtn').onclick = () => { if (Date.now() - newsT < 500) return; newsT = Date.now(); isTab('news') ? goBack() : go('news'); };
}
let lastHm = '';
function tick(){
  const hm = new Date(now()).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Hong_Kong'});
  if (hm === lastHm) return;                       // 每秒檢查，但只喺分鐘轉咗先重畫（時鐘唔會遲過 1 秒）
  lastHm = hm;
  $('clock').textContent = hm;
  $('clock').setAttribute('aria-label', L('現在時間 ', 'Time now ') + hm);
}
async function boot(){
  shell(); tick(); setInterval(tick, 1000);
  syncClockNow().then(tick).then(() => nightRailCheck()).catch(() => {});      // 深夜先會問：今晚港鐵係咪通宵行車（預早問，計路線嗰陣唔使等）
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncClockNow().then(tick); });   // 返嚟就再校一次
  const ld = $('loadTxt');
  // 第一次開喺弱網（月台、𨋢大堂）：20 秒後講清楚發生咩事，俾用家揀繼續等定重試
  const slow = setTimeout(() => { const b = $('boot'); if (!b) return; const p = document.createElement('p'); p.className = 'hint'; p.innerHTML = `${L('網絡好慢，第一次要下載全港路線資料（之後唔使）。可以繼續等，或者轉用 Wi-Fi 再試。', 'Slow connection. The first launch downloads all route data (only once). Keep waiting or try again on Wi-Fi.')} <button class="btn-d sm" type="button" onclick="location.reload()">${L('重試', 'Retry')}</button>`; b.querySelector('.hero, div')?.appendChild(p) || b.appendChild(p); }, 20000);
  try {
    S.DB = await loadDb(n => { $('bootBar').style.transform = `scaleX(${Math.min(.95, n / 8.4e6)})`; ld.textContent = L(`下載緊路線資料… ${(n / 1048576).toFixed(1)} MB`, `Downloading route data… ${(n / 1048576).toFixed(1)} MB`); });
  } catch (e) {
    clearTimeout(slow);
    $('boot').innerHTML = `<div class="hero"><h1>${L('載入唔到路線資料', 'Could not load route data')}</h1><p>${L('請檢查網絡再重新整理。', 'Check your connection and reload.')} (${esc(e.message)})</p></div>`;
    return;
  }
  await addTram(S.DB);
  clearTimeout(slow);
  ld.textContent = L('整理緊車站…', 'Indexing stops…');
  await new Promise(r => setTimeout(r, 20));
  buildIndex();
  $('boot').remove();
  const safe = (name, fn) => { try { fn(); } catch (e) { console.error('init ' + name, e); } };
  safe('wx', initWx); safe('account', initAccount);
  // 請瀏覽器唔好喺空間唔夠時清走 app 資料（常用地點、設定）；iPhone 加咗去主畫面效果最好
  try { navigator.storage?.persist?.(); } catch {}
  safe('nearby', initNearby); safe('home', initHome); safe('route', initRoute); safe('plan', initPlan); safe('saved', initSaved); safe('news', initNews); safe('trip', initTrip); safe('alerts', initAlerts); safe('push', () => initPush(pushLines));
  // 預設長期開啟實時定位：有上次 GPS 位置先即時顯示，同時背景啟動持續定位（除非用家刻意揀咗手動地點或者拒絕咗權限）
  const wantGps = store.get('gpsWant', true) || oldPick();      // 手動揀嘅地方只係暫時睇：隔咗半個鐘再開就返去自己位置
  const lastGps = store.get('lastGps', null);
  const saved = store.get('place', null);
  if (wantGps && lastGps) setHere({...lastGps, label: L('你嘅位置', 'Your location'), mode: 'gps'});
  else if (saved) setHere({...saved, mode: 'manual'});
  // 一開就要有答案：超過 10 分鐘冇用就由首頁開始；啱啱先切走過就留返喺原本嗰頁
  const tab0 = Date.now() - store.get('tabAt', 0) < 600000 ? store.get('tab', 'near') : 'near';
  // 長按 app 圖示嘅捷徑（iPhone 可以用「捷徑」app 開同一條網址）
  const jump = new URLSearchParams(location.search).get('go');
  if (jump) history.replaceState(history.state, '', location.pathname + location.hash);
  if (jump === 'home' || jump === 'work') emit('goto', jump);
  if (jump === 'wall') setTimeout(openWall, 300);
  go(jump === 'route' ? 'route' : jump || dueCommute() || tab0 === 'news' ? 'near' : tab0);      // 通勤時間一開就見到倒數
  safe('meet', initMeet); safe('last', initLast); loadExits().then(() => emit('exits'));
  // 自動開啟長期實時定位（唔使撳「定位」掣；如果未授權而瀏覽器要求先有手勢，首次輕觸畫面都會自動啟動）
  let wantAuto = wantGps && !store.get('gpsDenied', false);
  const autoGps = () => { if (wantAuto) startGps(false, true); };
  if (navigator.permissions?.query) navigator.permissions.query({name: 'geolocation'}).then(p => { if (p.state === 'denied') { store.set('gpsDenied', true); return; }
    // 之前誤記做「拒絕咗」但其實有權限（舊版熄分頁時會咁）：開返自動定位
    if (p.state === 'granted' && store.get('gpsDenied', false)) { store.del('gpsDenied'); wantAuto = S.here?.mode !== 'manual'; }
    if (wantAuto) startGps(false, true); }).catch(autoGps);
  else autoGps();
  window.addEventListener('pointerdown', () => {
    if (store.get('gpsWant', true) && !store.get('gpsDenied', false) && !gpsOn() && S.here?.mode !== 'manual') startGps(false, true);
  }, {once: true, passive: true});
  try { if (sessionStorage.getItem('hkgo:reopen') === 'settings') { sessionStorage.removeItem('hkgo:reopen'); openSettings(); } } catch {}   // 喺設定改語言：載入完返返去設定
  window.addEventListener('online', () => { S.online = true; emit('net'); });
  window.addEventListener('offline', () => { S.online = false; emit('net'); });
  // 記低幾時離開，下次開先知要唔要返首頁
  const left = () => store.set('tabAt', Date.now());
  window.addEventListener('pagehide', left);
  document.addEventListener('visibilitychange', () => { if (document.hidden) left(); });
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------- 自動更新：iPhone 加咗去主畫面嘅 app 唔會自己重新載入，會一直用舊版 ---------- */
// 返嚟 app（或者開 app 3 秒後）就睇下網上有冇新版本；有就即刻換（出門倒數進行中或者打緊字就等陣先）
let verAt = 0;
async function shellReady(v){
  for (let i = 0; i < 40; i++) {
    const ks = await caches.keys();
    if (ks.includes('hkgo-shell-v' + v) && !ks.includes('hkgo-shell-v' + APP_VER)) return true;
    await new Promise(r => setTimeout(r, 500));
  }
  return false;
}
export async function checkUpdate(manual){
  if (window.HKGO_BUNDLED || location.protocol !== 'https:') { if (manual) toast(L('呢個版本唔使檢查', 'Not applicable here')); return false; }
  if (!manual && Date.now() - verAt < 300000) return false;
  verAt = Date.now();
  try {
    const txt = await fetch('sw.js?v=' + Date.now(), {cache: 'no-store'}).then(r => r.text());
    const live = +(/hkgo-shell-v(\d+)/.exec(txt) || [])[1];
    if (!live || live <= APP_VER) { if (manual) toast(L(`已經係最新版本（${APP_VER}）`, `Up to date (v${APP_VER})`)); return false; }
    const reg = await navigator.serviceWorker?.getRegistration?.(); await reg?.update?.().catch(() => {});
    // 新版本成套下載好、舊版清走咗先重新載入，否則開返嚟都係舊版
    if (reg && !await shellReady(live)) { if (manual) toast(L('網絡慢，新版本未下載完，下次開會自動更新', 'Slow connection. The update will apply next time'), 4000); verAt = 0; return true; }
    if (!manual && sessionStorage.getItem('hkgo:upd') === String(live)) return true;      // 試過更新到呢版：唔好不停重新載入
    const busy = store.get('trip', null) || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    if (busy && !manual) { toast(L('有新版本，完成之後會自動更新', 'Update ready. Will apply when you’re done'), 4000); verAt = 0; return true; }
    toast(L(`更新緊到最新版本（${live}）…`, `Updating to v${live}…`), 2000);
    try { sessionStorage.setItem('hkgo:upd', String(live)); } catch {}
    setTimeout(() => location.reload(), 600);
    return true;
  } catch { if (manual) toast(L('檢查唔到，請檢查網絡', 'Could not check. Check connection')); return false; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
// 禁止放大縮細成個畫面（保留 Leaflet 地圖入面嘅兩指縮放／滾輪縮放）
const inMap = e => !!e.target?.closest?.('.leaflet-container');
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(ev, e => { if (!inMap(e)) e.preventDefault(); }, {passive: false});
}
document.addEventListener('touchstart', e => { if (e.touches.length > 1 && !inMap(e)) e.preventDefault(); }, {passive: false});
document.addEventListener('wheel', e => { if (e.ctrlKey && !inMap(e)) e.preventDefault(); }, {passive: false});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '_', '0'].includes(e.key)) e.preventDefault();
});
setTimeout(() => checkUpdate(), 3000);
boot();
