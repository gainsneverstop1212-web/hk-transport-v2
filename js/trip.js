// 港住走 · 出門倒數模式（由出門、等車、搭車到落車提示）
import {S, $, esc, store, L, nm, hhmm, mins, now, nextDepAfter, dayOff, setFlaps, tilesFor, routeLabel, rideName, routeTiles, lineTiles, lineName, stopName, stopLoc, dist, rideMin, avgWait, guessDep, railNext, mtrTip,
  speak, notify, chime, primeSound, toast, icon, saveSettings} from './core.js';
import {legExit, exitNear, exitTxt, spotOf, spotTxt, saveSpot, SPOTS, MTR_FAST} from './exits.js';
import {saveIcs} from './ics.js';
import {cycle, etaFor} from './eta.js';
import {isRoad, jamMin, loadTraffic} from './traffic.js';
import {openHail} from './hail.js';
import {lockable, locked as isLocked, lockOn, lockWanted, lockToggle} from './lock.js';
const MOBILE = matchMedia('(pointer:coarse)').matches;
import {holding, openSheet, closeSheet, addLayer, back, on, emit, gpsOn} from './ui.js';
import {planTrip, toTrip, legChips} from './plan.js';
import {logTrip} from './habit.js';
import {logStart, logDone, logCancel} from './report.js';
import {pushJob} from './push.js';
import {wxLine} from './wx.js';
import {shareTrip} from './share.js';

let layer = false, trip = null, lists = [], tick = null, poll = null, wake = null, gpsW = null, pos = null, lastSay = '', shown = false, lastSig = '', lowBatt = false, wantWake = false;
let planBList = [], planBAt = 0, planBBusy = false, planBTimer = null;
// iPhone：網頁 app 鎖咗機或者轉咗去第二個 app 就唔會再跑，提示會遲到
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
navigator.getBattery?.().then(b => { const f = () => { lowBatt = b.level < 0.2 && !b.charging; }; f(); b.addEventListener('levelchange', f); b.addEventListener('chargingchange', f); }).catch(() => {});

export function initTrip(){
  // 共用 ui.js 嘅主 GPS 訊號，唔會開兩條 watchPosition 白白耗電
  on('fix', p => { if (trip) pos = p; });
  const saved = store.get('trip', null);
  if (saved && now() - saved.startedAt < 3 * 3600e3 && saved.stage !== 'done') { trip = saved; start(false); }
  // 返嚟 app：即刻重新計，錯過咗嘅提示會即時補發（paint 會檢查邊個提示未響過）
  document.addEventListener('visibilitychange', () => { if (!document.hidden && trip) { wake = null; load(); paint(true); } });
}
export const tripOn = () => !!trip && trip.stage !== 'done';
// 首頁顯示進行緊嘅行程
let card = null;
export const tripCard = () => tripOn() ? card : null;
export const openTrip = () => { if (trip && !shown) { tapAt = Date.now(); open(); } };
let tapAt = 0;                                      // 啱啱開咗或者轉咗畫面：同一個位置嘅第二下撳唔算
const sameTrip = (a, b) => legSig(a) === legSig(b);
// swap：由倒數入面轉方案（Plan B、其他路線），唔使再問
export function startTrip(t, swap){
  if (!t.legs?.length) return;
  if (!swap && tripOn()) {
    if (trip.stage === 'prep' && !t.riding && sameTrip(trip, t)) { trip.pick[0] = t.b0 || trip.pick[0]; save(); tapAt = Date.now(); if (!shown) open(); paint(true); return; }
    askReplace(t); return;
  }
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  LN()?.requestPermissions?.().catch?.(() => {});
  trip = {...t, stage: 'prep', li: 0, pick: t.legs.map((_, i) => i ? null : t.b0 || null), est: [t.e0 || t.b0 || null], boardedAt: [], leftAt: null, startedAt: now(), alerted: {}, buf: store.get('tripBuf', 0), wxF: S.wx?.factor || 1};
  primeSound();
  if (t.riding) { trip.stage = 'ride'; trip.boardedAt = [now()]; trip.leftAt = trip.left0 = now(); (trip.seen ||= {}).board0 = 1; }      // 已經喺車上：由搭車嗰步開始
  save(); emit('tripstart'); tapAt = Date.now(); start(true);
  if (t.riding) watchGps();
}
// 已經有行程進行緊：唔可以靜靜雞換走
function askReplace(t){
  const now0 = trip.legs[trip.li], nm0 = L(`搭 ${rname(now0)}`, rname(now0)) + (trip.to?.label ? L(`去${trip.to.label}`, ` to ${trip.to.label}`) : '');
  openSheet(`<h2 class="sh-title">${L('你仲有行程進行緊', 'You have a trip in progress')}</h2><p class="hint">${esc(nm0)}</p>
    <div class="sh-btns"><button class="btn-y big" id="tkKeep" type="button">${L('繼續原本行程', 'Keep current trip')}</button><button class="btn-d big" id="tkNew" type="button">${L('改做新行程', 'Start the new one')}</button></div>`, c => {
    c.querySelector('#tkKeep').onclick = () => closeSheet(() => { tapAt = Date.now(); if (trip && !shown) open(); });
    c.querySelector('#tkNew').onclick = () => closeSheet(() => startTrip(t, true));
  });
}
export function cancelTrip(){
  if (!trip) return;
  const old = trip, logged = old.stage === 'go' && !old.li;
  stop();
  toast(L('已取消行程', 'Trip cancelled'), 7000, [L('還原', 'Undo'), () => {
    if (trip) return;
    trip = old; save(); emit('tripstart'); tapAt = Date.now(); start(true);
    if (trip.stage !== 'prep') watchGps();
    if (logged) logStart(trip, chain().arriveT);
  }]);
}
const save = () => store.set('trip', trip);
// 班次時間有變（實時到站提早或者延誤 2 分鐘以上）：提示用家，出門時間已經跟住改
let lastBoard = null, shiftMsg = '', shiftUntil = 0;
function checkShift(cur, i){
  if (!cur || trip.stage === 'ride') { lastBoard = null; return; }
  if (cur.est) return;                              // 未有到站資料前嘅估計唔算：只比較真實到站時間
  const key = i + ':' + trip.stage;
  const sk = trip.skip?.[i] || 0; if (lastBoard && lastBoard.sk !== sk) lastBoard = null;      // 自己趕唔切（或者追返）先轉咗班，唔係架車延誤或者提早
  if (lastBoard && lastBoard.key === key && Math.abs(cur.boardT - lastBoard.t) >= 120000) {
    const later = cur.boardT > lastBoard.t;
    shiftMsg = L(`班次時間有變：${hhmm(lastBoard.t)} → ${hhmm(cur.boardT)}（${later ? '延誤' : '提早'}）${trip.stage === 'prep' ? '，出門時間已經跟住改' : ''}`, `Bus time changed: ${hhmm(lastBoard.t)} → ${hhmm(cur.boardT)} (${later ? 'delayed' : 'earlier'})${trip.stage === 'prep' ? '. Leave time updated' : ''}`);
    shiftUntil = now() + 90000;
    if (later || trip.stage !== 'ride') loadPlanB(false);
    if (trip.stage === 'prep') { toast(shiftMsg, 5000); speak(later ? L('班次延誤，出門時間延後', 'Bus delayed, leave later') : L('班次提早，請早啲出門', 'Bus earlier, leave sooner')); }
  }
  lastBoard = {key, t: cur.boardT, sk};
}
function start(show){
  lists = trip.legs.map(() => null); lastBoard = null; shiftMsg = ''; shiftUntil = 0;
  planBList = []; planBAt = 0; planBBusy = false; clearTimeout(planBTimer);
  clearInterval(tick); clearInterval(poll);
  tick = setInterval(paint, 1000);
  poll = setInterval(() => { if (!document.hidden || isLocked()) load(); }, 20000);
  if (show && lockWanted() && trip.stage !== 'done') lockOn();
  load();
  planBTimer = setTimeout(() => { if (trip) loadPlanB(true); }, 1200);
  show ? open() : pill();
}
function stop(){
  if (layer) { layer = false; back(); }          // 一齊清走返回鍵記錄
  clearInterval(tick); clearInterval(poll); tick = poll = null;
  clearTimeout(planBTimer); planBTimer = null; planBList = []; planBAt = 0; planBBusy = false;
  if (gpsW != null) { navigator.geolocation.clearWatch(gpsW); gpsW = null; }
  if (trip?.stage === 'go' && !trip.li) logCancel(trip);          // 出咗門但未上車就取消：唔計落每月報告
  pushJob('trip', null);
  release(); cancelNative(); trip = null; store.del('trip');
  $('trip').hidden = true; $('trip').innerHTML = ''; showPill(false); shown = false;
  document.body.classList.remove('tripping'); emit('tripend');
}
// 倒數畫面加入返回鍵記錄：Android 撳返回會收細倒數，唔會關咗後面嘅頁或者離開 app
function open(){ if (!layer) { layer = true; addLayer(() => { layer = false; pill(); }); } lastSig = ''; shown = true; $('trip').hidden = false; showPill(false); document.body.classList.add('tripping'); paint(true); }
// 收細咗嘅倒數擺喺頂欄下面，唔會遮住鍵盤同方案
function showPill(v){ $('tripPill').hidden = !v; document.body.classList.toggle('haspill', v); }
function pill(){ if (!trip) return; shown = false; $('trip').hidden = true; document.body.classList.remove('tripping'); release(); showPill(true); paint(); }

let waking = false;
async function lockScreen(){
  if (waking || wake || document.hidden || !('wakeLock' in navigator)) return;
  waking = true;
  try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } catch {} finally { waking = false; }
}
// 螢幕常亮：等車、搭車先開；出門前仲有 10 分鐘以上唔開；低電量（<20%）自動唔開；用家可以喺「設定」關
function wakeFor(stage, rem){
  const want = shown && S.set.awake !== 'off' && !lowBatt && (stage === 'go' || stage === 'ride' || (stage === 'prep' && rem < 600000));
  wantWake = want;
  if (want) lockScreen(); else if (wake) release();
}
function release(){ try { wake?.release(); } catch {} wake = null; }
function watchGps(){
  if (S.gpsFix) pos = S.gpsFix;
  // 如果主 GPS 已經開緊追蹤，直接共用佢嘅訊號，唔再開第二條 watchPosition
  if (gpsOn() || gpsW != null || !('geolocation' in navigator)) return;
  gpsW = navigator.geolocation.watchPosition(p => { const a = p.coords.accuracy; if (pos && a > 150 && a > pos.acc * 2 && Date.now() - pos.at < 60000) return; pos = {lat: p.coords.latitude, lng: p.coords.longitude, acc: a, at: Date.now()}; }, () => {}, {enableHighAccuracy: true, maximumAge: 5000, timeout: 25000});
}

async function load(){
  if (!trip) return;
  const memo = cycle();
  if (trip.legs.some(l => isRoad(l.co))) loadTraffic();
  await Promise.all(trip.legs.map(async (l, i) => {
    if (i < trip.li) return;
    const r = S.DB.routeList[l.key];
    const res = await etaFor(memo, l.co, r, l.board, l.bseq, l.aseq);
    if (!res.err || !lists[i]) lists[i] = res;
  }));
  paint();
  scheduleNative();
}

/* ---------- App Store 版：用系統通知預約提醒（鎖機、轉咗 app 都會準時響） ---------- */
// 網頁版冇呢個功能（Capacitor 嘅 LocalNotifications 插件唔存在就乜都唔做）
const LN = () => window.Capacitor?.Plugins?.LocalNotifications;
const NIDS = [7101, 7102, 7103, 7104, 7105];
let nativeSig = '';
async function scheduleNative(){
  const ln = LN(); if (!ln || !trip) return;
  const c = chain(), ev = [];
  if (trip.stage === 'prep' && c.legs[0]) { const l = trip.legs[0], lv = c.legs[0].boardT - walkOf(0) * 60000; ev.push([lv - 2 * 60000, L('兩分鐘後出門', 'Leave in 2 minutes'), L(`${hhmm(lv)} 出門去 ${stopName(l.board)} 搭 ${rname(l)}`, `Leave ${hhmm(lv)} for ${rname(l)} at ${stopName(l.board)}`)], [lv, L('夠鐘出門！', 'Time to leave!'), L(`行去 ${stopName(l.board)} 搭 ${rname(l)}`, `Walk to ${stopName(l.board)} for the ${rname(l)}`)]); }
  trip.legs.forEach((l, k) => { if (k >= trip.li && c.legs[k] && l.aseq != null) ev.push([c.legs[k].alightT - 3 * 60000, L('準備落車', 'Get ready to get off'), L(`就快到 ${stopName(l.alight)}`, `Almost at ${stopName(l.alight)}`)]); });
  const list = ev.filter(([t]) => t > now() + 15000).slice(0, NIDS.length);
  const sig = list.map(([t]) => Math.round(t / 60000)).join(',');
  if (sig === nativeSig) return;                     // 時間冇變（以分鐘計）就唔使重新預約
  nativeSig = sig;
  try {
    await ln.cancel({notifications: NIDS.map(id => ({id}))});
    if (list.length) await ln.schedule({notifications: list.map(([t, title, body], k) => ({id: NIDS[k], title, body, schedule: {at: new Date(t - S.skew), allowWhileIdle: true}}))});
  } catch {}
}
function cancelNative(){ nativeSig = ''; try { LN()?.cancel({notifications: NIDS.map(id => ({id}))}); } catch {} }

/* ---------- 計時間 ---------- */
// 第一程步行時間 + 用家自訂預留（天橋、紅綠燈、等電梯）：直線距離計唔到呢啲
// 開始倒數之後天氣變咗（例如轉咗黃雨）：按比例調整第一程步行時間
const wxAdj = m => Math.ceil(m * (S.wx?.factor || 1) / (trip.wxF || 1));
// 第一程 = 落樓等𨋢（唔受天氣影響）+ 行路（天氣調整）+ 自訂預留；轉車程計埋港鐵站內轉綫步行時間（xferMin）
const walkOf = i => i === 0 ? (trip.door || 0) + wxAdj(trip.walk0 - (trip.door || 0)) + (trip.buf || 0) : (trip.legs[i].walk || 0) + (trip.legs[i].xferMin || 0);
const BUFS = [0, 3, 5];
// 衝唔衝得切：用而家離車站幾遠、你平時行幾快，同架車仲有幾耐到嚟比較
// 回傳平時步速要幾多秒；冇可靠位置或者已經喺車站就 null
function needSec(l){
  const p = lastPos(30000); if (!p) return null;
  const rail = l.co === 'mtr', d = dist(p, stopLoc(l.board)); if (d < (rail ? 150 : 40)) return null;
  return {d, s: d * 1.3 / ((S.set.walk || 75) / 60) * (S.wx?.factor || 1) + (rail ? 60 : 0)};      // 港鐵要入閘、落月台
}
// 跑都趕唔切嗰班：大鐘即刻轉數下一班。一轉咗就要行快啲都得先會轉返，費事 GPS 飄嚇跳嚟跳去
function catchable(l, i, list, T0){
  const n = needSec(l), was = trip.skip?.[i] || 0; if (!n) return was ? list.filter(e => e.sched || e.t > was) : list;
  const lost = e => !e.sched && (e.t - T0) / 1000 < n.s / (e.t <= was ? 1.4 : n.d < 700 ? 2.2 : 1.5);
  const ok = list.filter(e => !lost(e)), sk = ok.length ? Math.max(0, ...list.filter(lost).map(e => e.t)) : 0;
  if (sk !== was) { (trip.skip ||= [])[i] = sk || null; save(); }
  return ok.length ? ok : list;
}
function rush(l, cur, i, T0){
  const n = needSec(l), left = (cur.boardT - T0) / 1000; if (!n || cur.est || cur.sched || left < 5) return null;
  const x = n.s / left, sk = trip.skip?.[i], pre = sk && sk < cur.boardT ? L(`${hhmm(sk)} 嗰班趕唔切。`, `You’ll miss the ${hhmm(sk)}. `) : '';
  if (x <= .75) return {k: 'easy', t: pre + L('時間夠，慢慢行', 'Plenty of time. No rush')};
  if (x <= 1.05) return {k: 'ok', t: pre + L('照行就啱啱好', 'On time at your normal pace')};
  if (x <= 1.5) return {k: 'fast', t: pre + L('行快啲就趕到', 'Walk faster and you’ll make it')};
  if (x <= 2.2 && n.d < 700) return {k: 'run', t: pre + L('要跑先趕到！', 'Run and you’ll make it!')};
  return {k: 'lost', t: L('呢班趕唔切', 'You’ll miss this one')};
}
// 車上：由 GPS 最後見到嘅站開始計，唔好淨係死跟「上車時間 + 估計車程」
// 塞住喺兩個站之間：剩低嗰啲站嘅車程唔可以繼續扣，費事未到就倒數到 0
// rq：規劃嗰陣用落車站官方時間對過嘅比例（已經包塞車）；冇就自己估，再加路面塞車
const rideMs = (l, r, x, y) => y <= x ? 0 : (rideMin(r, l.co, x, y) * (l.rq || 1) + (!l.rq && isRoad(l.co) ? jamMin(r, l.co, x, y) : 0)) * 60000;
function rideEnd(l, r, i, b, T0){
  const m = trip.mark?.[i], k = m ? m.k : l.bseq, need = (x, y) => rideMs(l, r, x, y);
  const e = (m ? m.t : b) + need(k, l.aseq);
  return k < l.aseq && lastPos(60000) ? Math.max(e, T0 + need(k + 1, l.aseq) + 15000) : e;
}
function chain(){
  // 由目前狀態推算每程嘅上車、落車時間
  const T0 = now(), out = [];
  let t = T0;
  for (let i = 0; i < trip.legs.length; i++) {
    const l = trip.legs[i], r = S.DB.routeList[l.key];
    const ride = l.aseq != null ? rideMs(l, r, l.bseq, l.aseq) : 0;
    if (i < trip.li) { out.push(null); continue; }
    if (i === trip.li && trip.stage === 'ride') { const b = trip.boardedAt[i] || T0, at = l.aseq == null ? b : rideEnd(l, r, i, b, T0); out.push({boardT: b, alightT: at, live: true, boarded: true}); t = at; continue; }
    let earliest;
    if (i === trip.li) earliest = trip.stage === 'prep' ? T0 + walkOf(i) * 60000 : Math.max(T0, (trip.leftAt || T0) + walkOf(i) * 60000 - 60000);
    else earliest = t + walkOf(i) * 60000;
    let list = (lists[i]?.list || []).filter(e => e.t >= T0 - 30000);
    if (i === trip.li && trip.stage === 'go' && list.length) { const ok = catchable(l, i, list, T0); if (ok.length) list = ok; }
    let pickE = null;
    if (trip.pick[i]) {      // 揀返時間最接近嗰班：港鐵兩分鐘一班，攞第一個「差唔多」就會跟錯前一班
      const gapTo = e => Math.abs(e.t - trip.pick[i]);
      pickE = list.filter(e => gapTo(e) < 150000).sort((a, b) => gapTo(a) - gapTo(b))[0] || null;
    }
    const e = pickE || list.find(x => x.t >= earliest - 30000);
    // 冇實時／時間表資料：第一次估計嘅班次時間要「釘住」，唔可以每秒用「而家 + 平均等候」重新估，
    // 否則倒數會永遠停喺同一個數甚至越倒越多（估計時間跟住時鐘一齊行）
    let boardT;
    if (e) boardT = e.t;
    else {
      trip.est = trip.est || [];
      const prev = trip.est[i];
      boardT = prev && prev >= earliest - 30000 ? prev : ((l.co === 'mtr' || l.co === 'lightRail') && railNext(lists[i]?.list, earliest)) || guessDep(r, l.co, l.bseq, earliest, lists[i]) || nextDepAfter(r, l.co, l.bseq, earliest - 30000) || earliest + avgWait(r, l.co, earliest) * 60000;      // 收咗車：等聽朝頭班，唔可以當「半個鐘後有車」
      if (prev !== boardT) { trip.est[i] = boardT; save(); }
    }
    out.push({boardT, alightT: boardT + ride, live: !!e && !e.sched, sched: !!e?.sched, est: !e, list});
    t = boardT + ride;
  }
  return {legs: out, arriveT: t + (trip.walkEnd || 0) * 60000};
}
const clock = ms => {
  const neg = ms < 0, s = Math.floor(Math.abs(ms) / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
  return (neg ? '-' : '') + (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(ss).padStart(2, '0');
};
const rname = l => rideName(S.DB.routeList[l.key]);
const tiles = l => tilesFor(S.DB.routeList[l.key]);
const Y = t => `<em>${hhmm(t)}</em>`;

function stopsLeft(l){
  const curPos = pos || S.gpsFix;
  if (!curPos || l.aseq == null) return null;
  const st = S.DB.routeList[l.key]?.stops[l.co];
  if (!st) return null;
  // 單調遞增追蹤站序：只喺目前進度起計前 5 個站內搵最近站（並且真係行近到 350 米內先推進），避免循環線／兜路誤判早報落車
  trip.maxIdx = trip.maxIdx || {};
  let cur = Math.max(l.bseq, trip.maxIdx[trip.li] ?? l.bseq);
  const end = Math.min(l.aseq, cur + 5);
  let bi = cur, bd = Infinity;
  for (let k = cur; k <= end; k++) {
    const p = stopLoc(st[k]); if (!p) continue;
    const d = dist(curPos, p);
    if (d < bd) { bd = d; bi = k; }
  }
  // iPhone 鎖機時 JS 會停，解鎖嗰陣架車可能已經行過咗 5 個站以上：窗口內冇站喺附近，就喺餘下全部站搵（要再近啲，200 米內先信）
  if (bd >= 350 && end < l.aseq) {
    for (let k = end + 1; k <= l.aseq; k++) {
      const p = stopLoc(st[k]); if (!p) continue;
      const d = dist(curPos, p);
      if (d < 200 && d < bd) { bd = d; bi = k; }
    }
  }
  if (bi > cur && bd < 350) { cur = bi; trip.maxIdx[trip.li] = cur; (trip.mark ||= [])[trip.li] = {k: cur, t: Math.min(now(), curPos.at ? now() - (Date.now() - curPos.at) : now())}; save(); }
  const ap = stopLoc(l.alight), dA = ap ? dist(curPos, ap) : Infinity;
  // 坐過站：去過落車站，又快過行路咁離開；或者已經去到後面嗰啲站
  const ov = (trip.over ||= {}), T = now();
  if (dA < 150) { (trip.atOff ||= {})[trip.li] ??= T; ov[trip.li] = 0; }
  else if (!ov[trip.li] && l.co !== 'tram' && (curPos.acc || 0) < 120 && dA > 350) {
    const t0 = trip.atOff?.[trip.li], fast = t0 && T - t0 < 240000 && dA > 450 && dA / Math.max(1, (T - t0) / 1000) > 2.5;
    const past = cur >= l.aseq - 1 && !t0 && st.slice(l.aseq + 1, l.aseq + 5).some(id => { const q = stopLoc(id); return q && dist(curPos, q) < 90 && dist(q, ap) > 300; });
    if (fast || (past && !st.slice(l.bseq, l.aseq).some(id => dist(curPos, stopLoc(id)) < 120))) { ov[trip.li] = T; save(); }
  }
  return {left: Math.max(0, l.aseq - cur), dAlight: dA, over: !!ov[trip.li]};
}

/* ---------- 上車、落車：去到車站附近先撳得 ---------- */
const FIX_MAX = 90000;
const lastPos = max => { const p = [pos, S.gpsFix].filter(Boolean).sort((a, b) => b.at - a.at)[0]; return p && Date.now() - p.at < max && p.acc <= 500 ? p : null; };
const near = (p, q, r) => !!(p && q && dist(p, q) <= r + Math.min(p.acc || 0, 150));
// 回傳 {ok, known, d}：known = 有可靠位置；d = 離車站幾遠
function atStop(a, max = FIX_MAX){
  const i = trip.li, l = trip.legs[i], A = stopLoc(l.board), B = l.alight ? stopLoc(l.alight) : null, pt = a === 'board' ? A : B;
  if (!pt || trip.seen?.[a + i]) return {ok: true, known: true};
  const p = lastPos(max); if (!p) return {ok: false, known: false};
  const rail = l.co === 'mtr', span = A && B ? dist(A, B) : Infinity, d = dist(p, pt);
  // 港鐵站大、出口遠，範圍要闊啲；上落車站好近就縮細，費事一上車就當到咗
  const base = rail ? 500 : 200, inside = d <= Math.max(60, Math.min(base + Math.min(p.acc || 0, 150), span * .6));
  let ok = inside;
  if (a === 'board') {
    // 屋企就喺車站隔籬：啱啱先撳完「我出咗門」，未行到車站就唔算
    if (ok && d > (rail ? 250 : 80) && now() - (trip.leftAt || 0) < walkOf(i) * 18000) ok = false;
    // 上咗車先記得撳：出咗門夠鐘行到車站，人又已經喺條路線後面嘅站附近
    // （唔可以睇「下一班幾時到」：架車走咗，計出嚟已經係再下一班）
    if (!ok && l.aseq != null && now() - (trip.leftAt || 0) > walkOf(i) * 60000 && (!trip.p0 || dist(p, trip.p0) > 300)) {
      const st = S.DB.routeList[l.key]?.stops[l.co] || [];
      ok = st.slice(l.bseq + 1, l.aseq + 1).some(id => near(p, stopLoc(id), rail ? 350 : 150));
    }
  } else if (!ok) {
    // 落咗車行緊先撳：已經去到下一程嘅車站或者目的地
    const nx = trip.legs[i + 1];
    ok = nx ? near(p, stopLoc(nx.board), nx.co === 'mtr' ? 300 : 120) && dist(p, A) > 300 : trip.to?.lat != null && near(p, trip.to, 150) && dist(p, A) > 300;
  }
  if (ok) { (trip.seen ||= {})[a + i] = 1; save(); }       // 去過就記低：之後入咗月台冇訊號都撳得
  return {ok, known: true, d};
}
// 即刻攞一次最新位置（地底可能攞唔到，最多等 7 秒）
const freshPos = () => new Promise(res => {
  if (!('geolocation' in navigator)) { res(); return; }
  const to = setTimeout(res, 7000), end = () => { clearTimeout(to); res(); };
  navigator.geolocation.getCurrentPosition(p => { pos = {lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at: Date.now()}; end(); }, end, {enableHighAccuracy: true, maximumAge: 5000, timeout: 6000});
});
const far = d => d >= 1000 ? L(`${(d / 1000).toFixed(1)} 公里`, `${(d / 1000).toFixed(1)} km`) : L(`${Math.max(10, Math.round(d / 10) * 10)} 米`, `${Math.max(10, Math.round(d / 10) * 10)} m`);
let checking = false;
async function tryStep(a){
  if (checking) return;
  const t = trip, i = t.li, stage = t.stage, l = t.legs[i], stop = stopName(a === 'board' ? l.board : l.alight), same = () => trip === t && t.li === i && t.stage === stage;
  let r = atStop(a, 20000);
  // 最近 90 秒內嘅位置離車站好遠，就算一路坐緊車都未到得：即刻講，唔使等定位
  if (!r.ok) { const q = atStop(a), p = lastPos(FIX_MAX); if (q.known && !q.ok && p && q.d - 650 > (Date.now() - p.at) / 1000 * 20) r = {...q, sure: true}; }
  if (!r.ok && !r.sure) {
    checking = true; toast(L('確認緊你嘅位置…', 'Checking where you are…'), 7000);
    try { await freshPos(); } finally { checking = false; }
    if (!same()) return;
    r = atStop(a, 20000);
  }
  if (r.ok) { $('toast')?.classList.remove('on'); doStep(a); return; }
  if (r.known) {
    toast(a === 'board' ? L(`未到上車位置：離${stop}仲有約 ${far(r.d)}。去到附近先可以撳「我上咗車」`, `Not at the stop yet: ${stop} is about ${far(r.d)} away. Get close, then tap “I’m on board”`)
      : L(`未到落車位置：離${stop}仲有約 ${far(r.d)}。去到附近先可以撳「我落咗車」`, `Not there yet: ${stop} is about ${far(r.d)} away. Get close, then tap “I’ve got off”`), 6000);
    paint(true); return;
  }
  // 地底或者冇開定位：用時間把關，太早唔俾撳；時間差唔多就問一問先
  const since = now() - (a === 'board' ? t.leftAt || 0 : t.boardedAt[i] || 0), need = (a === 'board' ? walkOf(i) : rideMin(S.DB.routeList[l.key], l.co, l.bseq, l.aseq)) * 60000;
  if (since < need * .4) {
    const m = Math.max(1, Math.round((need - since) / 60000));
    toast(a === 'board' ? L(`攞唔到位置。按時間計，仲有約 ${m} 分鐘先行到${stop}`, `No location. By time, ${stop} is still about ${m} min away`)
      : L(`攞唔到位置。按時間計，仲有約 ${m} 分鐘先到${stop}`, `No location. By time, ${stop} is still about ${m} min away`), 6000);
    return;
  }
  $('toast')?.classList.remove('on');
  openSheet(`<h2 class="sh-title">${a === 'board' ? L(`已經喺${esc(stop)}上咗車？`, `On board at ${esc(stop)}?`) : L(`已經喺${esc(stop)}落咗車？`, `Got off at ${esc(stop)}?`)}</h2><p class="hint">${L('而家攞唔到你嘅位置（例如喺地底），所以要你確認一下。', 'Your location isn’t available (for example underground), so please confirm.')}</p>
    <div class="sh-btns"><button class="btn-y big" id="stYes" type="button">${a === 'board' ? L('係，上咗車', 'Yes, on board') : L('係，落咗車', 'Yes, got off')}</button><button class="btn-d big" id="stNo" type="button">${L('未', 'Not yet')}</button></div>`, c => {
    c.querySelector('#stYes').onclick = () => closeSheet(() => { if (same()) doStep(a); });
    c.querySelector('#stNo').onclick = () => closeSheet();
  });
}
function doStep(a){
  tapAt = Date.now();
  if (a === 'board') { trip.stage = 'ride'; trip.boardedAt[trip.li] = now(); save(); watchGps(); paint(); return; }
  (trip.offAt ||= [])[trip.li] = now();
  if (trip.li < trip.legs.length - 1) { trip.li++; trip.stage = 'go'; trip.leftAt = now(); }
  else { trip.stage = 'done'; logDone(trip); }
  save(); load(); paint();
}

/* ---------- 畫面 ---------- */
function paint(force){
  if (!trip) return;
  const c = chain(), T0 = now(), i = trip.li, l = trip.legs[i], cur = c.legs[i];
  let label, big, lines = [], btns, say = '', alert = '', note = '';
  checkShift(cur, i);
  if (trip.stage === 'prep') {
    const leaveT = cur.boardT - walkOf(0) * 60000, rem = leaveT - T0;
    if (trip.pick[0] && rem < -90000) { trip.pick[0] = null; save(); toast(L('嗰班趕唔切，已改搭下一班', 'Missed it. Switched to the next one')); }
    // 熄咗 app 都會提：伺服器唔會再睇到站時間，所以寫明係幾點計
    if (rem > 150000) pushJob('trip', {at: leaveT - 120000, title: L(`2 分鐘後出門搭 ${rname(l)}`, `Leave in 2 min for ${rname(l)}`), body: L(`${hhmm(leaveT)} 出門，趕 ${hhmm(cur.boardT)} 嗰班。最新班次打開 app 睇`, `Leave ${hhmm(leaveT)} for the ${hhmm(cur.boardT)}. Open the app for live times`)});
    const only = !trip.from && !walkOf(0);      // 淨係倒數架車到站（離個站太遠，唔計行路）
    label = only ? L(`${esc(rname(l))} 仲有`, `${esc(rname(l))} in`) : rem > 0 ? L('距離出門仲有', 'Leave in') : L('夠鐘出門！', 'Time to go!');
    if (cur.est && cur.boardT - T0 > 3 * 3600e3) alert = L(`而家冇車。下一班約${dayOff(cur.boardT) > dayOff(T0) ? '聽日 ' : ' '}${hhmm(cur.boardT)}，可以撳「改搭其他車」`, `No service now. Next is about ${hhmm(cur.boardT)}${dayOff(cur.boardT) > dayOff(T0) ? ' tomorrow' : ''}. Tap Change trip for other options`);
    big = clock(Math.max(0, rem));
    const bufTxt = trip.buf ? L(` + 預留 ${trip.buf} 分鐘`, ` + ${trip.buf} min spare`) : '';
    const dTxt = trip.door ? L(`落樓等𨋢 ${trip.door} 分鐘 + `, `${trip.door} min lift + `) : '', wk = wxAdj(trip.walk0 - (trip.door || 0));
    lines.push(only ? L(`喺 ${esc(stopName(l.board))} 上車`, `Board at ${esc(stopName(l.board))}`) : L(`${Y(leaveT)} 出門 · ${dTxt}行 ${wk} 分鐘${bufTxt}去 ${esc(stopName(l.board))}`, `Leave ${Y(leaveT)} · ${dTxt}walk ${wk} min${bufTxt} to ${esc(stopName(l.board))}`));
    lines.push(L(`趕 ${Y(cur.boardT)} 嗰班 ${esc(rname(l))}`, `Catch the ${Y(cur.boardT)} ${esc(rname(l))}`) + (cur.est ? `<small>${L('（估計，暫無實時資料）', ' (estimated)')}</small>` : cur.sched ? `<small>${L('（時間表班次）', ' (scheduled)')}</small>` : ''));
    if (trip.to) lines.push(L(`約 ${Y(c.arriveT)} 到 ${esc(trip.to.label)}`, `Arrive ~${Y(c.arriveT)} at ${esc(trip.to.label)}`));
    btns = [['left', 'y', icon.door, L('我出咗門', 'I’ve left')], ['other', 'd', icon.list, L('改搭其他車', 'Change trip')], ['cancel', 'd', icon.x, L('取消', 'Cancel')]];
    say = rem > 0 ? L(`仲有 ${Math.ceil(rem / 60000)} 分鐘就要出門，${hhmm(leaveT)} 出門，搭 ${hhmm(cur.boardT)} 嗰班 ${rname(l)}`, `Leave in ${Math.ceil(rem / 60000)} minutes to catch the ${hhmm(cur.boardT)} ${rname(l)}`) : L('夠鐘出門', 'Time to leave');
    if (rem <= 120000 && rem > 0 && !trip.alerted.pre) { trip.alerted.pre = 1; save(); speak(L('仲有兩分鐘就要出門', 'Two minutes until you leave')); }
    if (rem <= 0 && !trip.alerted.leave) { trip.alerted.leave = 1; save(); notify(L('夠鐘出門！', 'Time to leave!'), L(`行去 ${stopName(l.board)} 搭 ${rname(l)}`, `Walk to ${stopName(l.board)} for the ${rname(l)}`)); speak(L(`夠鐘出門，去${stopName(l.board)}搭${rname(l)}`, `Time to leave for the ${rname(l)}`)); }
  } else if (trip.stage === 'go') {
    const rem = cur.boardT - T0;
    label = L(`${rname(l)} 仲有`, `${rname(l)} due in`);
    big = clock(Math.max(0, rem));
    const toStop = pos ? Math.round(dist(pos, stopLoc(l.board))) : null;
    lines.push(i > 0 && !walkOf(i) ? L(`喺 ${esc(stopName(l.board))} 轉車`, `Change at ${esc(stopName(l.board))}`) : i > 0 ? L(`喺 ${esc(stopName(trip.legs[i - 1].alight))} 行 ${walkOf(i)} 分鐘去 ${esc(stopName(l.board))} 轉車`, `Walk ${walkOf(i)} min to ${esc(stopName(l.board))} to change`) : toStop != null && toStop < (l.co === 'mtr' ? 100 : 40) ? L(`你已經喺 ${esc(stopName(l.board))}`, `You’re at ${esc(stopName(l.board))}`) : L(`行去 ${esc(stopName(l.board))}`, `Walk to ${esc(stopName(l.board))}`) + (toStop != null ? toStop >= 1000 ? L(` · 仲有 ${(toStop / 1000).toFixed(1)} 公里`, ` · ${(toStop / 1000).toFixed(1)} km to go`) : L(` · 仲有 <b class="dyn-m">${toStop}</b> 米`, ` · <b class="dyn-m">${toStop}</b> m to go`) : ''));
    const ru = rush(l, cur, i, T0);
    if (ru?.k === 'run' || ru?.k === 'lost') alert = ru.t; else if (ru) lines.unshift(`<b class="exit">${esc(ru.t)}</b>`);
    if (ru?.k === 'run' && !trip.alerted['r' + i]) { trip.alerted['r' + i] = 1; save(); try { navigator.vibrate?.([200, 80, 200, 80, 200]); } catch {} speak(L('要跑先趕到', 'Run to catch it')); }
    const exP = i > 0 ? legExit(trip.legs, i - 1, trip.to) : null, enN = l.co === 'mtr' && (i === 0 || trip.legs[i - 1].co !== 'mtr') ? exitNear(l.board, i ? stopLoc(trip.legs[i - 1].alight) : trip.from, !i && trip.from?.mode === 'gps') : null;
    if (exP) lines.push(L(`行 <b class="exit">${esc(exitTxt(exP))}</b>出站`, `Leave by <b class="exit">${esc(exitTxt(exP))}</b>`));
    if (enN) lines.push(L(`由 <b class="exit">${esc(exitTxt(enN))}</b>入站最近`, `Nearest way in: <b class="exit">${esc(exitTxt(enN))}</b>`));
    const sp = spotTxt(trip.legs, i, trip.to); if (sp) lines.push(`<b class="exit">${esc(sp)}</b>`);
    lines.push(L(`${esc(rname(l))} 往 ${esc(nm(S.DB.routeList[l.key].dest))} · ${Y(cur.boardT)} 到站`, `${esc(rname(l))} to ${esc(nm(S.DB.routeList[l.key].dest))} · due ${Y(cur.boardT)}`));
    if (trip.to) lines.push(L(`約 ${Y(c.arriveT)} 到 ${esc(trip.to.label)}`, `Arrive ~${Y(c.arriveT)} at ${esc(trip.to.label)}`));
    note = L('保持呢個畫面開住，先收到到站提示', 'Keep this screen open for alerts');
    btns = [['board', 'y', icon.bus, L('我上咗車', 'I’m on board')], ['other', 'd', icon.list, L('改搭其他車', 'Change trip')], ['cancel', 'd', icon.x, L('取消', 'Cancel')]];
    say = L(`${rname(l)} 仲有 ${Math.max(0, Math.round(rem / 60000))} 分鐘到`, `${rname(l)} arrives in ${Math.max(0, Math.round(rem / 60000))} minutes`);
  } else if (trip.stage === 'ride') {
    if (l.aseq == null) {
      label = L('已經上車', 'On board'); big = L('一路順風', 'Have a good trip');
      lines.push(L(`${esc(rname(l))} 往 ${esc(nm(S.DB.routeList[l.key].dest))}`, `${esc(rname(l))} to ${esc(nm(S.DB.routeList[l.key].dest))}`));
      btns = [['finish', 'y', icon.door, L('完成', 'Done')]];
    } else {
      const sl = stopsLeft(l), rem = sl && sl.dAlight < 150 ? 0 : cur.alightT - T0;
      label = L('落車仲有', 'Get off in');
      big = clock(Math.max(0, rem));
      lines.push(L(`喺 ${esc(stopName(l.alight))} 落車`, `Get off at ${esc(stopName(l.alight))}`) + (sl?.left ? L(` · 仲有 ${sl.left} 個站`, ` · ${sl.left} stop${sl.left === 1 ? '' : 's'} to go`) : ''));
      const ex = legExit(trip.legs, i, trip.to), exS = ex ? L(`，行 ${exitTxt(ex)}`, `, ${exitTxt(ex)}`) : '';
      if (ex) lines.push(L(`落車行 <b class="exit">${esc(exitTxt(ex))}</b>`, `Take <b class="exit">${esc(exitTxt(ex))}</b>`));
      note = L('保持呢個畫面開住，先收到落車提示', 'Keep this screen open to get the alight alert');
      const nx = trip.legs[i + 1];
      if (nx) lines.push(xferLine(c, i));
      else if (trip.to) lines.push(L(`約 ${Y(c.arriveT)} 到 ${esc(trip.to.label)}`, `Arrive ~${Y(c.arriveT)} at ${esc(trip.to.label)}`));
      // 兩階段提示：快將到站（仲有 2 個站／約 3 分鐘）→ 下一站落車（仲有 1 個站／300 多米）
      const near = sl?.over ? false : sl ? (sl.left <= 1 || sl.dAlight < 350) : rem < 90000;
      const soon = !near && !sl?.over && (sl ? sl.left <= 2 : rem < 210000);
      const nx2 = trip.legs[i + 1];
      if (near) {
        alert = nx2 ? L(`下一站落車，轉 ${rname(nx2)}！`, `Next stop. Change to ${rname(nx2)}!`) : L('下一站落車！', 'Next stop. Get off!');
        if (!trip.alerted['a' + i]) { trip.alerted['a' + i] = 1; save(); chime(); notify(alert, stopName(l.alight) + exS); speak(L(`下一站${stopName(l.alight)}，準備落車${exS}`, `Next stop ${stopName(l.alight)}, get ready to get off${exS}`)); }
        // 真係到咗：再提一次，費事聽漏
        if (sl && sl.dAlight < 150 && !trip.alerted['n' + i]) { trip.alerted['n' + i] = 1; save(); chime(); notify(L('到喇，而家落車！', 'You’re here. Get off now!'), stopName(l.alight) + exS, 'hkgo-now'); speak(L(`到${stopName(l.alight)}喇，而家落車`, `This is ${stopName(l.alight)}. Get off now`)); }
        if (sl && sl.dAlight < 150) alert = L('到喇，而家落車！', 'You’re here. Get off now!');
      } else if (soon) {
        alert = L('快將到站，準備落車', 'Almost there. Get ready');
        if (!trip.alerted['p' + i]) { trip.alerted['p' + i] = 1; save(); chime(); notify(alert, L(`${stopName(l.alight)} 落車`, `Get off at ${stopName(l.alight)}`)); speak(L(`仲有兩個站就到${stopName(l.alight)}`, `Two stops to ${stopName(l.alight)}`)); }
      }
      btns = [['alight', 'y', icon.door, L('我落咗車', 'I’ve got off')], ...(l.co === 'gmb' ? [['hail', 'd', icon.speak, L('幫我嗌落車', 'Call my stop')]] : []), ...(planBTargets() ? [['other', 'd', icon.list, L('改搭其他車', 'Change trip')]] : []), ['cancel', 'd', icon.x, L('取消', 'Cancel')]];
      if (sl?.over) {
        label = L(`過咗 ${esc(stopName(l.alight))}`, `Past ${esc(stopName(l.alight))}`); big = L('坐過咗站', 'Missed stop');
        alert = L('下一站落車！', 'Get off at the next stop!'); lines = [L('落咗車之後，由嗰度計過條路線', 'Once off, plan again from there')]; note = '';
        if (planBTargets()) btns = [['other', 'y', icon.list, L('由呢度計過路線', 'Re-plan from here')], ['alight', 'd', icon.door, L('我落咗車', 'I’ve got off')], ['cancel', 'd', icon.x, L('取消', 'Cancel')]];
        if (!trip.alerted['o' + i]) { trip.alerted['o' + i] = 1; save(); chime(); notify(big, alert, 'hkgo-now'); speak(L('坐過咗站，下一站落車', 'You missed your stop. Get off at the next one')); }
      }
      say = sl?.over ? L('坐過咗站，下一站落車', 'You missed your stop. Get off at the next one') : L(`仲有大約 ${Math.max(0, Math.round(rem / 60000))} 分鐘，喺${stopName(l.alight)}落車`, `About ${Math.max(0, Math.round(rem / 60000))} minutes to ${stopName(l.alight)}`);
    }
  } else {
    label = L('到咗！', 'Arrived'); big = hhmm(T0);
    lines.push(trip.to ? esc(trip.to.label) : '');
    const ex = legExit(trip.legs, trip.legs.length - 1, trip.to); if (ex) lines.push(L(`行 <b class="exit">${esc(exitTxt(ex))}</b>出站`, `Leave by <b class="exit">${esc(exitTxt(ex))}</b>`));
    btns = [['finish', 'y', icon.door, L('完成', 'Done')]];
    say = L('到咗目的地', 'You have arrived');
  }
  // 有可靠位置而又未到：粒掣變淡，下面寫清楚點解
  const step = btns[0]?.[0], g = step === 'board' || step === 'alight' ? atStop(step) : null, locked = !!g && g.known && !g.ok;
  if (locked) note = step === 'board' ? L(`去到${stopName(l.board)}附近，先可以撳「我上咗車」`, `Get near ${stopName(l.board)} before tapping “I’m on board”`) : L(`去到${stopName(l.alight)}附近，先可以撳「我落咗車」。喺第二個站落咗？撳下面「改搭其他車」`, `Get near ${stopName(l.alight)} before tapping “I’ve got off”. Got off elsewhere? Tap Change trip below`);
  if (shiftMsg && now() < shiftUntil) lines.unshift(`<span class="shift">${esc(shiftMsg)}</span>`);
  if (trip.stage === 'prep' || trip.stage === 'go') { const w = wxLine(); if (w) lines.push(w.replace(/^<p /, '<span ').replace(/<\/p>$/, '</span>')); }
  lastSay = say;
  wakeFor(trip.stage, trip.stage === 'prep' ? cur.boardT - walkOf(0) * 60000 - T0 : 0);
  if (shown && IOS && (trip.stage === 'go' || trip.stage === 'ride') && !note) note = L('保持呢個畫面開住，先收到提示', 'Keep this screen open for alerts');
  if (isLocked() && !locked) note = '';                       // 鎖屏倒數開咗：唔使再叫人保持畫面開住
  card = {stage: trip.stage, label: label.replace(/<[^>]+>/g, ''), big, alert, lines: lines.filter(Boolean).slice(0, 2)};
  emit('triptick', card);
  const pl = $('tripPill');
  if (!shown) {
    if (!pl.hidden) pl.innerHTML = `${/^[\d:]+$/.test(big) ? `<span class="tp-t">${big}</span>` : ''}<span class="tp-l">${esc(label.replace(/<[^>]+>/g, ''))}<small>${esc(rname(l))}</small></span>`;
    return;
  }
  const prog = progress(c);
  const srText = trip.stage === 'done' ? L('到咗', 'You’ve arrived') : !/^[\d:]+$/.test(big) ? `${label.replace(/<[^>]+>/g, '')} ${big}` : `${label.replace(/<[^>]+>/g, '')} ${Math.max(0, Math.round(((trip.stage === 'prep' ? c.legs[i].boardT - walkOf(0) * 60000 : trip.stage === 'go' ? c.legs[i].boardT : (c.legs[i]?.alightT || T0)) - T0) / 60000))} ${L('分鐘', 'min')}`;
  const pbTargets = trip.stage !== 'done' ? planBTargets() : null;
  const bestB = pbTargets ? planBList[0] : null;
  const bSave = bestB ? Math.round((c.arriveT - bestB.arriveT) / 60000) : 0;
  const pbHot = !!(bestB && ((shiftMsg && now() < shiftUntil) || bSave >= 3));
  const pbKey = !pbTargets ? '0' : bestB ? bestB.legs.map(x => x.key).join('+') + '@' + Math.round(bestB.arriveT / 60000) + ':' + (pbHot ? 1 : 0) : (planBBusy ? 'busy' : 'idle');
  const pbTxt = bestB
    ? L(`${bSave >= 3 ? '有快啲嘅路線' : '塞車？可以轉搭'}：${bestB.legs.map(rname).join(' → ')}（約 ${hhmm(bestB.arriveT)} 到${bSave >= 2 ? `，快 ${bSave} 分鐘` : ''}）`, `${bSave >= 3 ? 'Faster route' : 'Delayed? Try'}: ${bestB.legs.map(rname).join(' → ')} (~${hhmm(bestB.arriveT)}${bSave >= 2 ? `, ${bSave}m faster` : ''})`)
    : '';
  // 啱啱喺港鐵落車：問一次邊段車廂最近出口，記低俾下次用（唔答都冇影響）
  const k0 = trip.stage === 'done' ? trip.legs.length - 1 : trip.stage === 'go' ? i - 1 : -1, sq = k0 >= 0 && now() - (trip.offAt?.[k0] || 0) < 12 * 60000 ? spotOf(trip.legs, k0, trip.to) : null, sEx = sq && !sq.v ? legExit(trip.legs, k0, trip.to) : null;
  const ask = sq && !sq.v ? `<section class="card spot"><h2>${sEx ? L(`車廂邊段最近 ${esc(sEx.ref)} 出口？`, `Which part of the train was closest to Exit ${esc(sEx.ref)}?`) : L('車廂邊段轉車最近？', 'Which part of the train was closest for the change?')}</h2><p class="hint">${L('撳一下記低，下次提你企邊。', 'Tap once and we’ll remind you next time.')}</p><div class="seg">${SPOTS().map(([v, n]) => `<button type="button" data-a="spot" data-k="${esc(sq.k)}" data-v="${v}">${n}</button>`).join('')}</div></section>` : '';
  const sig = [ask ? sq.k : '', label, lines.join('|').replace(/<b class="dyn-m">\d+<\/b>/g, ''), btns.map(b => b[0]).join(',') + locked + isLocked(), alert, note, prog, wantWake, lowBatt, S.set.awake, pbKey].join('§');
  const box = $('trip');
  // 只喺內容真係變咗先成塊重畫；平時每秒淨係換倒數數字，掣唔會被重建（唔會食咗撳掣，讀屏焦點唔會走）
  if (force || sig !== lastSig || !box.querySelector('.trip-big')) {
    if (!force && holding(paint)) return;
    lastSig = sig;
    const main = btns.find(b => b[1] === 'y'), rest = btns.filter(b => b[1] !== 'y'), awake = S.set.awake !== 'off';
    const more = [
      // 平時收埋喺「改搭其他車」；真係有快啲嘅路線或者塞車先獨立出嚟
      pbHot && ['planb', icon.swap, esc(pbTxt), pbHot],
      trip.stage === 'go' && l.co === 'mtr' && l.aseq != null && !spotTxt(trip.legs, i, trip.to) && ['fast', icon.rail, L('企邊個車廂最近出口？去港鐵 app 睇', 'Which car is nearest the exit? See the MTR app')],
      trip.stage === 'prep' && ['buf', icon.walk, L(`額外預留 ${trip.buf || 0} 分鐘（天橋、紅綠燈），撳一下改`, `Extra ${trip.buf || 0} min for footbridges and lights. Tap to change`)],
      trip.stage !== 'done' && trip.to && ['share', icon.share, L('分享行程俾屋企人或者朋友', 'Share my trip')],
      trip.stage !== 'done' && lockable && MOBILE && ['lock', icon.lock, isLocked() ? L('鎖屏倒數開咗，撳一下熄', 'Lock screen countdown is on. Tap to stop') : L('鎖咗機都睇到倒數（會停咗播緊嘅歌）', 'Show the countdown on the lock screen (pauses your music)')],
      trip.stage !== 'done' && ['cal', icon.bell, IOS ? L('加入行事曆提醒，鎖機都會響', 'Add calendar alarms that work when locked') : L('加入行事曆提醒', 'Add calendar alarms')]].filter(Boolean);
    const old = box.querySelector('.trip-big')?.dataset.t, y = box.scrollTop;
    box.innerHTML = `<div class="trip-in">
    <header class="trip-h"><button class="lk" data-a="min" type="button">${icon.back}${L('返回', 'Back')}</button>
      <button class="round" data-a="say" type="button" aria-label="${L('讀出', 'Read aloud')}">${icon.speak}</button></header>
      ${alert ? `<div class="trip-alert" role="alert">${esc(alert)}</div>` : ''}
      <h1 class="trip-lbl">${label}</h1>
      <div class="${/^[\d:]+$/.test(big) ? 'trip-big flaps' : 'trip-big trip-word'}" aria-hidden="true"></div>
      <p class="sr" aria-live="polite">${esc(srText)}</p>
      <div class="trip-lines">${lines.filter(Boolean).map(x => `<p>${x}</p>`).join('')}</div>
      ${main ? `<button class="btn-y big${locked ? ' wait' : ''}" data-a="${main[0]}" type="button"${locked ? ' aria-disabled="true"' : ''}>${main[3]}</button>${locked ? `<p class="trip-note why">${esc(note)}</p>` : ''}` : ''}
      ${rest.length ? `<div class="trip-links">${rest.map(([a,,, x]) => `<button class="lk" data-a="${a}" type="button">${x}${a === 'cancel' ? '' : icon.chev}</button>`).join('')}</div>` : ''}
      ${note && !locked ? `<p class="trip-note">${esc(note)}${IOS ? L('。想鎖機都收到，撳下面「鎖咗機都睇到倒數」。', '. To get them when locked, turn on the lock screen countdown below.') : ''}</p>` : ''}
      ${wantWake ? `<p class="trip-note">${L('螢幕會保持常亮', 'Screen stays on')}</p>` : lowBatt && awake ? `<p class="trip-note">${L('電量低過 20%，已停用螢幕常亮', 'Battery below 20%. Keep-awake paused')}</p>` : ''}
      ${ask}
      <section class="card"><ol class="line" aria-label="${L('行程', 'Journey')}">${prog}</ol></section>
      ${more.length ? `<section class="card trip-more">${more.map(([a, ic, x, hot]) => `<button data-a="${a}" type="button"${hot ? ' class="hot"' : ''}>${ic}<span>${x}</span>${icon.chev}</button>`).join('')}</section>` : ''}
    </div>`;
    const bigEl = box.querySelector('.trip-big');
    if (bigEl.classList.contains('flaps')) { if (/^[\d:]+$/.test(old || '')) setFlaps(bigEl, old); setFlaps(bigEl, big); }
    else { bigEl.textContent = big; bigEl.dataset.t = big; }
    box.scrollTop = y;
  } else {
    const bigEl = box.querySelector('.trip-big');
    if (bigEl.classList.contains('flaps')) setFlaps(bigEl, big);
    const sr = box.querySelector('.sr'); if (sr.textContent !== srText) sr.textContent = srText;
    const m = lines.join('').match(/<b class="dyn-m">(\d+)<\/b>/), dm = box.querySelector('.dyn-m');
    if (m && dm && dm.textContent !== m[1]) dm.textContent = m[1];
  }
}
// 轉車實時判斷：落車後行去轉車站，邊班趕得切、邊班趕唔切
function xferLine(c, i){
  const nx = trip.legs[i + 1], w = walkOf(i + 1), arr = c.legs[i].alightT + w * 60000, T0 = now();
  const list = (lists[i + 1]?.list || []).filter(e => e.t >= T0);
  const miss = list.filter(e => e.t < arr - 30000 && e.t >= c.legs[i].alightT - 60000).pop();
  const nxt = c.legs[i + 1], inM = t => Math.max(0, Math.round((t - T0) / 60000));
  let s = w ? L(`落車後行 ${w} 分鐘轉 ${esc(rname(nx))}`, `Then walk ${w} min to the ${esc(rname(nx))}`) : L(`落車後同站轉 ${esc(rname(nx))}`, `Then change to the ${esc(rname(nx))} here`);
  if (miss) s += L(`：${Y(miss.t)} 嗰班（${inM(miss.t)} 分鐘後）<b class="late">趕唔切</b>，搭 ${Y(nxt.boardT)} 嗰班（${inM(nxt.boardT)} 分鐘後）`,
    `: the ${Y(miss.t)} (in ${inM(miss.t)} min) is <b class="late">too soon</b>, take the ${Y(nxt.boardT)} (in ${inM(nxt.boardT)} min)`);
  else if (nxt.boardT - arr > 25 * 60000) { const g = Math.round((nxt.boardT - arr) / 60000); s += L(`：要等 ${Y(nxt.boardT)} 嗰班，<b class="late">喺車站等 ${g} 分鐘</b>${nxt.est ? '（估計）' : ''}`, `: next is ${Y(nxt.boardT)}, <b class="late">a ${g} min wait</b>${nxt.est ? ' (est.)' : ''}`); }
  else s += L(`：<b class="go">趕得切</b> ${Y(nxt.boardT)} 嗰班（${inM(nxt.boardT)} 分鐘後${nxt.est ? '，估計' : ''}）`, `: <b class="go">you’ll make</b> the ${Y(nxt.boardT)} (in ${inM(nxt.boardT)} min${nxt.est ? ', est.' : ''})`);
  const tip = (nx.co === 'mtr' || trip.legs[i].co === 'mtr') ? mtrTip(nx.board) : '';
  if (tip) s += `<br><small class="mtr-tip">${L('貼士：', 'Tip: ')}${esc(tip)}</small>`;
  return s;
}
// 直行時間線：出門、每程上車落車、到達
function progress(c){
  const i = trip.li, st = trip.stage, out = [];
  const li = (state, t, title, sub) => out.push(`<li class="${state}"><time>${t ? hhmm(t) : ''}</time><span class="dot" aria-hidden="true"></span><div><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div></li>`);
  if (trip.from || walkOf(0)) li(st === 'prep' ? 'now' : 'done', st === 'prep' ? c.legs[0].boardT - walkOf(0) * 60000 : trip.left0 || trip.leftAt, L('出門', 'Leave'), trip.door ? L(`落樓 ${trip.door} 分鐘，行 ${walkOf(0) - trip.door} 分鐘`, `${trip.door} min downstairs, ${walkOf(0) - trip.door} min walk`) : L(`行 ${walkOf(0)} 分鐘`, `${walkOf(0)} min walk`));
  trip.legs.forEach((l, k) => {
    const x = c.legs[k], past = k < i || st === 'done';
    li(past || (k === i && st === 'ride') ? 'done' : k === i && st === 'go' ? 'now' : '', past ? trip.boardedAt[k] : x?.boardT, L(`搭 ${esc(rname(l))}`, `Take ${esc(rname(l))}`), esc(stopName(l.board)));
    if (l.aseq != null) li(past ? 'done' : k === i && st === 'ride' ? 'now' : '', past ? trip.offAt?.[k] : x?.alightT, L(`喺${esc(stopName(l.alight))}落車`, `Get off at ${esc(stopName(l.alight))}`), trip.legs[k + 1] && walkOf(k + 1) ? L(`行 ${walkOf(k + 1)} 分鐘轉車`, `Walk ${walkOf(k + 1)} min to change`) : '');
  });
  if (trip.to && (trip.walkEnd || trip.legs[trip.legs.length - 1].aseq == null)) li(st === 'done' ? 'now' : '', st === 'done' ? null : c.arriveT, L(`到${esc(trip.to.label)}`, `Arrive at ${esc(trip.to.label)}`), trip.walkEnd ? L(`落車行 ${trip.walkEnd} 分鐘`, `${trip.walkEnd} min walk`) : '');
  return out.join('');
}

/* ---------- 撳掣 ---------- */
document.addEventListener('click', e => {
  const pl = e.target.closest('#tripPill');
  if (pl && trip) { open(); return; }
  const b = e.target.closest('#trip [data-a]'); if (!b || !trip) return;
  const a = b.dataset.a; primeSound();
  if (a === 'spot') { saveSpot(b.dataset.k, b.dataset.v); toast(L('記低咗，下次會提你企邊', 'Saved. We’ll remind you next time')); paint(true); return; }
  if (a === 'fast') { window.open(MTR_FAST, '_blank', 'noopener'); return; }
  if (['left', 'board', 'alight', 'cancel', 'finish'].includes(a)) { if (Date.now() - tapAt < 800) return; tapAt = Date.now(); }
  if (a === 'min') { if (layer) back(); else pill(); }
  else if (a === 'say') speak(lastSay);
  else if (a === 'cal') calendar();
  else if (a === 'share') { const c = chain(); shareTrip(trip, c, c.legs[0] ? c.legs[0].boardT - walkOf(0) * 60000 : null); }
  else if (a === 'buf') { trip.buf = BUFS[(BUFS.indexOf(trip.buf || 0) + 1) % BUFS.length]; store.set('tripBuf', trip.buf); trip.est = []; save(); paint(true); }
  else if (a === 'cancel') cancelTrip();
  else if (a === 'finish') stop();
  else if (a === 'left') { logTrip(trip); trip.pick[0] = chain().legs[0].boardT; trip.stage = 'go'; trip.leftAt = trip.left0 = now(); trip.p0 = lastPos(FIX_MAX); logStart(trip, chain().arriveT); pushJob('trip', null); save(); watchGps(); paint(); }
  else if (a === 'board' || a === 'alight') tryStep(a);
  else if (a === 'other') other();
  else if (a === 'lock') lockToggle().then(v => { toast(v ? L('開咗，鎖機試下睇', 'On. Lock your phone to see it') : L('已熄', 'Off')); if (trip) paint(true); });
  else if (a === 'hail') openHail(trip?.legs[trip.li]?.alight);
  else if (a === 'planb') other();
});

const legSig = o => (o?.legs || []).map(x => x.key + '@' + x.board + '>' + x.alight).join('|');
function planBTargets(){
  if (!trip) return null;
  const to = trip.alts?.to || (trip.to?.lat != null ? trip.to : null);
  if (!to) return null;
  const cur = pos || S.gpsFix;
  let from = trip.stage === 'prep'
    ? (trip.alts?.from || (trip.from?.lat != null ? trip.from : null) || (cur?.lat != null ? {lat: cur.lat, lng: cur.lng, here: true, label: L('而家位置', 'Current location')} : null))
    : (cur?.lat != null ? {lat: cur.lat, lng: cur.lng, here: true, label: L('而家位置', 'Current location')} : null);
  if (!from && trip.stage !== 'prep') {
    const l = trip.legs[trip.li], pt = stopLoc(trip.stage === 'go' ? l?.board : l?.alight);
    from = pt ? {lat: pt.lat, lng: pt.lng, label: stopName(trip.stage === 'go' ? l.board : l.alight)} : trip.alts?.from || (trip.from?.lat != null ? trip.from : null);
  }
  return from ? {from, to} : null;
}
async function loadPlanB(force){
  if (!trip || trip.stage === 'done' || planBBusy) return;
  if (!force && planBList.length && now() - planBAt < 60000) return;
  const tg = planBTargets(); if (!tg) return;
  planBBusy = true;
  try {
    const curSig = legSig(trip);
    const opts = await planTrip(tg.from, tg.to, 8, {sort: 'fast', loose: true});
    // 走咗車／塞車先會撳 Plan B：第一程仲係搭返同一條線（好多時就係啱啱走咗嗰架車）唔算替代路線
    const rno = k => (S.DB.routeList[k]?.route || k || '').replace('*', '');
    const curRoute = rno(trip.legs[trip.li]?.key);
    planBList = (opts || []).filter(o => o.legs?.length && legSig(o) !== curSig && rno(o.legs[0].key) !== curRoute).slice(0, 4);
    planBAt = now();
  } catch {}
  finally {
    planBBusy = false;
    if (trip && shown) paint();
  }
}
// 改搭其他車：上面係同一條線嘅第二班，下面係其他路線（計緊就先出上面）
function other(){
  const c = chain(), i = trip.li, l = trip.legs[i], riding = trip.stage === 'ride', list = riding ? [] : (lists[i]?.list || []).filter(e => mins(e.t) >= 0), tg = planBTargets(), curArr = c.arriveT || now();
  const w = trip.stage === 'prep' ? walkOf(0) : 0;
  // 趕唔切嘅最多留一班做參考；而家揀緊嗰班標明
  const isCur = e => Math.abs(e.t - (c.legs[i]?.boardT || 0)) < 30000, tooLate = e => mins(e.t) < w && !isCur(e);
  const gone = list.filter(tooLate).length;
  const rows = list.slice(Math.max(0, gone - 1), Math.max(0, gone - 1) + 4).map(e => {
    const late = tooLate(e), on = isCur(e);
    return `<button class="pick${late ? ' late' : ''}" type="button" data-t="${e.t}" ${late ? 'disabled' : ''}>
      <span class="pk-t">${hhmm(e.t)}</span><span class="pk-m"><b>${esc(rname(l))}</b><small>${late ? L('趕唔切', 'Too soon') : (on ? L('而家揀緊 · ', 'Selected · ') : '') + (trip.stage === 'prep' ? L(`${hhmm(e.t - w * 60000)} 出門`, `leave ${hhmm(e.t - w * 60000)}`) : L(`${mins(e.t)} 分鐘後到`, `in ${mins(e.t)} min`))}${e.sched ? ' · ' + L('時間表', 'scheduled') : ''}</small></span></button>`;
  }).join('');
  const alt = card => {
    const box = card.querySelector('#planBList'); if (!box) return;
    box.innerHTML = planBList.length ? planBList.map((o, k) => {
      const df = Math.round((o.arriveT - curArr) / 60000);
      const dTag = df <= -2 ? ` · <b class="go">${L(`快 ${-df} 分鐘`, `${-df} min faster`)}</b>` : df >= 2 ? ` · ${L(`遲 ${df} 分鐘`, `${df} min later`)}` : ` · ${L('時間相若', 'similar ETA')}`;
      return `<button class="pick" type="button" data-k="${k}"><span class="pk-t">${hhmm(o.arriveT)}</span><span class="pk-m"><span class="legs">${legChips(o)}</span><small>${L(`${hhmm(o.leaveT)} 出門`, `leave ${hhmm(o.leaveT)}`)}${dTag}</small></span></button>`;
    }).join('') : planBBusy ? `<p class="loading">${L('搵緊其他路線…', 'Finding other routes…')}</p>` : `<p class="hint">${L('暫時搵唔到其他路線', 'No other routes right now')}</p>`;
  };
  openSheet(`<h2 class="sh-title">${L('改搭其他車', 'Change trip')}</h2>
    ${riding ? '' : `<h3 class="sh-sub">${L('同一條線 · 開車時間', 'Same route · departure time')}</h3><div class="picks" id="nextList">${rows || `<p class="hint">${L('暫時冇其他班次資料', 'No other departures available')}</p>`}</div>`}
    ${tg ? `<h3 class="sh-sub">${L(`其他路線去${esc(tg.to.label || '目的地')} · 到達時間`, `Other routes to ${esc(tg.to.label || 'your destination')} · arrival time`)}</h3><div class="picks" id="planBList"></div>` : ''}`, card => {
    card.querySelector('#nextList')?.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b || !trip) return; trip.pick[i] = +b.dataset.t; save(); closeSheet(); paint(); });
    if (!tg) return;
    if (!planBList.length || now() - planBAt > 25000) loadPlanB(true).then(() => alt(card));
    alt(card);
    card.querySelector('#planBList').onclick = e => {
      const b = e.target.closest('[data-k]'), o = b && planBList[+b.dataset.k]; if (!o) return;
      const altsKeep = trip?.alts || {from: tg.from, to: tg.to};
      closeSheet(() => { startTrip({...toTrip(o, tg.from, tg.to), alts: altsKeep}, true); toast(L('已轉咗路線', 'Route changed')); });
    };
  });
}

/* ---------- 行事曆提醒：iPhone 鎖咗機網頁 app 唔會響，行事曆鬧鐘一定會響 ---------- */
function calendar(){
  const c = chain(), ev = [];
  const add = (k, start, end, title, desc) => ev.push({start, end, title, desc});
  const i0 = trip.li;
  if (trip.stage === 'prep') { const l = trip.legs[0], lv = c.legs[0].boardT - walkOf(0) * 60000; add('leave', lv, c.legs[0].boardT, L(`港住走：出門搭 ${rname(l)}`, `Rushing HK: leave for ${rname(l)}`), L(`${hhmm(lv)} 出門 · 行去 ${stopName(l.board)} · ${hhmm(c.legs[0].boardT)} 班車`, `Leave ${hhmm(lv)} for ${stopName(l.board)}`)); }
  trip.legs.forEach((l, k) => {
    if (k < i0 || !c.legs[k] || l.aseq == null) return;
    const a = c.legs[k].alightT, nx = trip.legs[k + 1];
    add('off' + k, a - 3 * 60000, a, L(`港住走：準備喺 ${stopName(l.alight)} 落車`, `Rushing HK: get off at ${stopName(l.alight)}`), nx ? L(`落車後轉 ${rname(nx)}`, `Then change to ${rname(nx)}`) : L('就快到目的地', 'Almost there'));
  });
  if (!ev.length) { toast(L('揀咗落車站先可以加提醒', 'Pick an alight stop first')); return; }
  saveIcs(ev);
  toast(L('打開檔案就可以加入行事曆；時間有變要再加過', 'Open the file to add it; re-add if times change'), 5000);
}

/* ---------- 已經喺車上：揀個站就叫你落車 ---------- */
export function rideSheet(key, co, stops, a){
  const p = lastPos(FIX_MAX) || (S.here?.mode === 'gps' ? S.here : null);
  let b = -1, bd = Infinity;
  if (p) for (let k = 0; k < a; k++) { const d = dist(p, stopLoc(stops[k]) || p); if (stopLoc(stops[k]) && d < bd) { bd = d; b = k; } }
  const sure = b >= 0 && bd < 1500; if (!sure) b = Math.max(0, a - 1);
  openSheet(`<h2 class="sh-title">${L(`到${esc(stopName(stops[a]))}叫我落車`, `Alert me at ${esc(stopName(stops[a]))}`)}</h2>
    <p class="hint">${L('前兩個站提你準備，前一個站同到站再響。要保持畫面開住同開聲。', 'We warn you two stops before, then at one stop to go and on arrival. Keep the screen and sound on.')}${IOS ? L(' 想鎖機都收到，開始之後撳「鎖咗機都睇到倒數」。', ' To get them when locked, turn on the lock screen countdown once started.') : ''}</p>
    <label class="fld"><span>${sure ? L('你而家喺邊個站附近', 'You’re near') : L('攞唔到你喺條線邊度，請揀最近嘅站', 'Pick the stop you’re near')}</span><select id="rsB">${stops.slice(0, a).map((id, k) => `<option value="${k}"${k === b ? ' selected' : ''}>${esc(stopName(id))}</option>`).join('')}</select></label>
    <div class="sh-btns"><button class="btn-y big" id="rsGo" type="button">${icon.bell}<span>${L('開始', 'Start')}</span></button><button class="btn-d big" id="rsTry" type="button">${L('試聽提示聲', 'Test the sound')}</button></div>`, c => {
    c.querySelector('#rsTry').onclick = () => { primeSound(); chime(); speak(L('下一站，準備落車', 'Next stop, get ready to get off')); };
    c.querySelector('#rsGo').onclick = () => { primeSound(); const k = +c.querySelector('#rsB').value; closeSheet(() => startTrip({riding: true, from: null, walk0: 0, door: 0, legs: [{key, co, board: stops[k], bseq: k, alight: stops[a], aseq: a}], walkEnd: 0, to: {label: stopName(stops[a]), ...stopLoc(stops[a])}})); };
  });
}
