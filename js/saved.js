// 港住走 · 常用：智能主頁、常用地點、收藏路線、設定
import {S, $, esc, store, L, nm, liftTime, isLiftPeak, APP_VER, mins, hhmm, flaps, dayIdx, tilesFor, routeTiles, lineTiles, lrtTiles, lineName, stopName, stopLoc, dist, coTag, icon, saveSettings, clearData, refreshDb, onCellular, toast, applyTextSize} from './core.js';
import {cycle, etaFor, mtrBoard, lrtBoard} from './eta.js';
import {on, emit, places, savePlaces, favs, toggleFav, openSheet, closeSheet, attachPicker} from './ui.js';
import {planTrip, toTrip, legChips, planTo} from './plan.js';
import {openRoute} from './route.js';
import {startTrip} from './trip.js';
import {dueCommute, learned, describe, clearHabits, fmtMin, scheduleHabitNotifs} from './habit.js';
import {badLines, legLine, lineText} from './alerts.js';
import {wxLine} from './wx.js';
import {accountHtml, onAccountClick, mountGoogleBtn} from './account.js';
// iPhone／iPad 喺 Safari 分頁開（未加到主畫面）：冇 Notification，要加到主畫面先用到通知
const IOS_TAB = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let confirmCell = false, smart = null, smartAt = 0, smartBusy = false, favEta = new Map(), favAt = 0, favSort = store.get('favSort', 'near');
const placeByKey = k => k === 'home' ? places.home : k === 'work' ? places.work : k?.startsWith('c') ? (places.custom || [])[+k.slice(1)] : null;
export function initSaved(){
  $('v-saved').innerHTML = `<div class="wrap"><div id="smart"></div>
    <h2 class="sec">${L('常用地點', 'Places')}</h2><div id="plc" class="plc"></div>
    <div class="sec-h"><h2 class="sec">${L('常用路線', 'Pinned routes')}</h2><div class="seg sm" id="favSortSeg" role="group" aria-label="${L('常用路線排序', 'Sort pinned routes')}"><button type="button" data-a="favSort" data-v="near" aria-pressed="${favSort === 'near'}">${L('最近你', 'Nearest')}</button><button type="button" data-a="favSort" data-v="recent" aria-pressed="${favSort !== 'near'}">${L('最近加入', 'Recent')}</button></div></div><div id="favl"></div>
    <h2 class="sec">${L('設定', 'Settings')}</h2><div id="acct"></div><div id="setl" class="setl"></div></div>`;
  $('v-saved').addEventListener('click', e => { if (!onAccountClick(e)) onClick(e); });
  $('v-saved').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.fav-row[data-fid]')) { e.preventDefault(); onClick(e); } });
  const drawAcct = () => { $('acct').innerHTML = accountHtml(); mountGoogleBtn(); };
  drawAcct(); on('account', drawAcct);
  on('tab', t => { if (t === 'saved') mountGoogleBtn(); });
  // 樓層：打完先儲（支援屋企、學校／公司及自訂地點）
  $('v-saved').addEventListener('change', e => {
    const k = e.target.dataset?.floor, p = placeByKey(k); if (!p) return;
    const v = e.target.value.trim(); p.floor = v === '' ? null : Math.max(0, Math.min(120, Math.round(+v)));
    if (v === '') delete p.lift;
    savePlaces(); toast(L('已儲存樓層', 'Floor saved'));
  });
  on('tab', t => { if (t === 'saved') draw(true); });
  on('here', () => { if (!$('v-saved').hidden && favSort === 'near' && favs.size) drawFavs(); });
  on('places', () => { smartAt = 0; draw(true); });
  on('favs', () => { favAt = 0; if (!$('v-saved').hidden) draw(true); });
  // 天氣或者路線出事：重新計（步行時間、避開受影響路線）
  const redo = () => { smartAt = 0; if (!$('v-saved').hidden) draw(true); };
  on('wx', redo); on('alerts', redo);
  scheduleHabitNotifs();
  setInterval(() => { if (!$('v-saved').hidden && !document.hidden) draw(); }, 20000);
}
function target(){
  const h = new Date(Date.now() + 288e5).getUTCHours(), wd = dayIdx();   // 公眾假期當星期日
  const near = p => S.here && p && dist(S.here, p) < 400;
  // 學識咗嘅通勤習慣排第一：而家係平時出門前後，就直接計去嗰度
  const c = dueCommute();
  if (c) return {...c.to, label: c.label, icon: 'habit', habit: c, from: c.from};
  let t = null;
  if (places.work && wd >= 1 && wd <= 5 && h >= 5 && h < 12 && !near(places.work)) t = {...places.work, label: L('學校／公司', 'School / Work'), icon: 'work'};
  else if (places.home && !near(places.home)) t = {...places.home, label: L('屋企', 'Home'), icon: 'home'};
  else if (places.work && !near(places.work)) t = {...places.work, label: L('學校／公司', 'School / Work'), icon: 'work'};
  return t;
}
async function draw(force){
  drawPlaces(); drawSettings();
  const t = target(), sm = $('smart');
  if (!t) sm.innerHTML = `<div class="smart empty"><p class="lbl">${L('智能主頁', 'Smart home')}</p><h2>${L('設定屋企同學校／公司', 'Set Home and School / Work')}</h2><p>${L('設定之後，呢度會按時間自動話你知幾時出門：朝早去學校／返工，夜晚返屋企。', 'Then this card tells you when to leave — to work in the morning, home in the evening.')}</p></div>`;
  else if (!S.here && !t.from) sm.innerHTML = `<div class="smart empty"><p class="lbl">${L('去', 'To')} ${esc(t.label)}</p><h2>${L('需要你嘅位置', 'Needs your location')}</h2><p>${L('喺「附近」頁撳定位，或者揀一個地點。', 'Locate yourself on the Nearby tab first.')}</p></div>`;
  else if (!smartBusy && (!smart || Date.now() - smartAt > 180000 || smart.t.label !== t.label || (force && Date.now() - smartAt > 30000))) {
    if (!smart || smart.t.label !== t.label) sm.innerHTML = `<div class="smart"><p class="lbl">${L('去', 'To')} ${esc(t.label)}</p><p class="loading">${L('計緊最快路線…', 'Finding the fastest trip…')}</p></div>`;
    smartAt = Date.now(); smartBusy = true;
    try {
      // 未定位但係學識咗嘅通勤：用平時嘅起點計（通常係屋企）
      const from = S.here ? {lat: S.here.lat, lng: S.here.lng, label: S.here.label, kind: S.here.kind || null, noDoor: !!S.here.noDoor} : {...t.from, label: t.from.label || L('平時起點', 'Usual start')};
      const opts = await planTrip(from, t, 6).catch(() => []);
      // 路線出事：揀一個唔經受影響路線嘅方案
      const bad = badLines(), withLegs = opts.filter(o => o.legs.length), hit = o => o.legs.map(legLine).filter(k => bad.has(k));
      const best = withLegs[0], ok = withLegs.find(o => !hit(o).length);
      const o = ok || best || opts[0];
      smart = {t, o, from, avoided: best && ok && best !== ok ? hit(best) : null, stuck: best && !ok ? hit(best) : null};
    } finally {
      smartBusy = false;
    }
  }
  if (smart && t && (S.here || t.habit) && smart.t.label === t.label) {
    const o = smart.o;
    if (!o) sm.innerHTML = `<div class="smart"><p class="lbl">${L('去', 'To')} ${esc(t.label)}</p><h2>${L('搵唔到路線', 'No trip found')}</h2></div>`;
    else {
      const lv = mins(o.leaveT);
      const h = t.habit, warn = smart.avoided ? L(`${smart.avoided.map(lineText).join('、')} 有交通消息，已改用其他路線`, `${smart.avoided.map(lineText).join(', ')} disrupted — rerouted`)
        : smart.stuck ? L(`${smart.stuck.map(lineText).join('、')} 有交通消息，可能要預多啲時間`, `${smart.stuck.map(lineText).join(', ')} disrupted — allow extra time`) : '';
      sm.innerHTML = `<div class="smart"><p class="lbl">${L('去', 'To')} ${esc(t.label)}${h ? ` <span class="habit-tag">${L(`已學識 · ${h.wk ? '平日' : '週末'}通常 ${fmtMin(h.m)} 出門`, `Learned · usually ${fmtMin(h.m)}`)}</span>` : ''}</p>
        ${warn ? `<p class="wx wx-red" role="status"><span>${esc(warn)}</span></p>` : ''}${wxLine()}
        <p class="sm-lbl">${lv > 0 ? L('距離出門仲有', 'Leave in') : L('而家出門', 'Leave now')}</p>
        <div class="sm-big">${flaps(lv > 0 ? String(lv).padStart(2, '0') : '00', 'smart')}<span>${L('分', 'min')}</span></div>
        <p class="sm-l">${L(`${hhmm(o.leaveT)} 出門 · 約 ${hhmm(o.arriveT)} 到`, `Leave ${hhmm(o.leaveT)} · arrive ~${hhmm(o.arriveT)}`)}</p>
        <div class="legs">${legChips(o)}</div>
        <div class="sh-btns">${o.legs.length ? `<button class="btn-y big" data-a="smartGo" type="button">${icon.door}<span>${L('出門倒數', 'Countdown')}</span></button>`
          : `<a class="btn-y big" href="${esc(walkUrl(smart.from, smart.t))}" target="_blank" rel="noopener">${icon.walk}<span>${L('行路就到：步行導航', 'Walk there: directions')}</span></a>`}
        <button class="btn-d big" data-a="smartMore" type="button">${icon.list}<span>${L('其他方案', 'Other options')}</span></button></div></div>`;
    }
  }
  await drawFavs();
}
// 最好方案係直接行過去：出門倒數用唔到（冇車搭），改為開手機地圖步行導航
const IOS_UA = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const walkUrl = (a, b) => IOS_UA ? `https://maps.apple.com/?saddr=${a.lat},${a.lng}&daddr=${b.lat},${b.lng}&dirflg=w` : `https://www.google.com/maps/dir/?api=1&origin=${a.lat},${a.lng}&destination=${b.lat},${b.lng}&travelmode=walking`;
function drawPlaces(){
  const row = (k, lab, p) => `<div class="plc-r"><span class="plc-i">${k === 'home' ? '⌂' : k === 'work' ? '▤' : '★'}</span><span class="plc-t"><b>${esc(lab)}</b><small>${p ? esc(p.label) : L('未設定', 'Not set')}</small></span>
    ${p ? `<button class="btn-d sm" data-a="go" data-k="${k}" type="button">${L('去呢度', 'Go')}</button>` : ''}<button class="btn-d sm" data-a="set" data-k="${k}" type="button">${p ? L('更改', 'Change') : L('設定', 'Set')}</button>${p ? `<button class="btn-d sm plc-del" data-a="delPlace" data-k="${k}" type="button" aria-label="${esc(L('刪除 ', 'Remove ') + lab)}">✕</button>` : ''}</div>`;
  $('plc').innerHTML = row('home', L('屋企', 'Home'), places.home) + row('work', L('學校／公司', 'School / Work'), places.work)
    + (places.custom || []).map((c, i) => row('c' + i, c.label, c)).join('')
    + `<button class="btn-d sm addp" data-a="add" type="button">＋ ${L('加地點', 'Add place')}</button>`;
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
  const customFl = (places.custom || []).map((c, i) => fl('c' + i, c.label)).join('');
  const anyPlace = !!(places.home || places.work || (places.custom && places.custom.length));
  return `<div class="set-r door"><span>${L('出門預留：落樓＋等𨋢', 'Getting out: stairs + lift')}<small class="set-s">${auto
      ? L('自動：村屋、低矮樓宇 1 分鐘；高樓地區 3 分鐘，平日朝早繁忙時間 4 分鐘。常用地點填咗樓層就按樓層同有冇𨋢計。由車站出發唔計。', 'Auto: 1 min for low-rise, 3 min in high-rise areas (4 at weekday rush hour). Add floors for your saved places below.')
      : L('每次出門都加呢個固定時間（由車站出發除外）。', 'Always add this fixed time (except from a stop).')}</small></span>
    <div class="seg">${[['auto', '自動', 'Auto'], ['manual', '手動', 'Fixed']].map(([v, zh, en]) => `<button type="button" data-a="doorMode" data-v="${v}" aria-pressed="${(S.set.doorMode || 'auto') === v}">${L(zh, en)}</button>`).join('')}</div>
    ${auto ? (anyPlace ? fl('home', L('屋企', 'Home')) + fl('work', L('學校／公司', 'School / Work')) + customFl : `<p class="door-n">${L('喺上面設定常用地點，就可以填樓層。', 'Set saved places above to add floors.')}</p>`)
      : `<div class="seg">${[0, 2, 3, 5, 8].map(v => `<button type="button" data-a="door" data-v="${v}" aria-pressed="${(S.set.door ?? 3) === v}">${v ? v + L(' 分', ' min') : L('唔使', 'None')}</button>`).join('')}</div>`}
    ${auto && isLiftPeak() ? `<small class="door-n">${L('而家係平日朝早繁忙時間，等𨋢會計多啲。', 'It’s weekday rush hour now — lift waits are longer.')}</small>` : ''}</div>`;
}
function drawSettings(){
  // 用家打緊字（例如樓層）：唔好重畫，否則每 20 秒自動更新會清走打咗一半嘅字
  const ae = document.activeElement;
  if (ae && ae.tagName === 'INPUT' && $('setl')?.contains(ae)) return;
  const sp = [[60, '慢', 'Slow'], [75, '正常', 'Normal'], [90, '快', 'Fast']];
  const ft = [['adult', '成人', 'Adult'], ['student', '學生', 'Student'], ['elderly', '$2 長者', '$2 JoyYou']];
  $('setl').innerHTML = `
    <div class="set-r"><span>${L('語言', 'Language')}</span><div class="seg">${[['zh', '中文'], ['en', 'English']].map(([k, t]) => `<button type="button" data-a="lang" data-v="${k}" aria-pressed="${S.set.lang === k}">${t}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('車費類別', 'Fare type')}<small class="set-s">${L('影響路線車費同「最平」排序（學生＝港鐵約半價；$2＝長者／樂悠咭優惠）', 'Applies to route fares & Cheapest sort (Student = ~50% off MTR; $2 = JoyYou)')}</small></span><div class="seg">${ft.map(([v, zh, en]) => `<button type="button" data-a="fareType" data-v="${v}" aria-pressed="${(S.set.fareType || 'adult') === v}">${L(zh, en)}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('字體大小', 'Text size')}<small class="set-s">${L('長者或者睇唔清可以揀大字', 'Larger text for easier reading')}</small></span><div class="seg">${[['normal', '標準', 'Normal'], ['large', '大', 'Large'], ['xl', '特大', 'X-Large']].map(([v, zh, en]) => `<button type="button" data-a="text" data-v="${v}" aria-pressed="${S.set.text === v}">${L(zh, en)}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('步速（計出門時間用）', 'Walking pace')}</span><div class="seg">${sp.map(([v, zh, en]) => `<button type="button" data-a="walk" data-v="${v}" aria-pressed="${S.set.walk === v}">${L(zh, en)}</button>`).join('')}</div></div>
    ${doorRow()}
    <div class="set-r"><span>${L('出門同落車通知', 'Leave & alight alerts')}</span><button class="btn-d sm" data-a="notif" type="button">${'Notification' in window ? (Notification.permission === 'granted' ? L('已開啟', 'On') : L('開啟', 'Turn on')) : (IOS_TAB ? L('要先加到主畫面', 'Add to Home Screen first') : L('唔支援', 'Unsupported'))}</button></div>
    <div class="set-r"><span>${L('自動學識通勤習慣', 'Learn my commute')}<small class="set-s">${L('用出門倒數 3 日或以上，就會喺平時出門前自動出建議。未登入時只存喺呢部機；登入後會隨帳戶同步。', 'After 3+ days of countdowns, suggests your usual trip automatically. Stored locally when signed out; syncs with your account when signed in.')}</small>${learned().map(g => `<small class="set-s habit-l">· ${esc(describe(g))}</small>`).join('')}</span><div class="sh-inline"><div class="seg">${[['on', '開', 'On'], ['off', '關', 'Off']].map(([v, zh, en]) => `<button type="button" data-a="learn" data-v="${v}" aria-pressed="${S.set.learn === v}">${L(zh, en)}</button>`).join('')}</div><button class="btn-d sm" data-a="forget" type="button">${L('清除紀錄', 'Clear')}</button></div></div>
    <div class="set-r"><span>${L('螢幕常亮（出門倒數時）', 'Keep screen on (countdown)')}<small class="set-s">${('getBattery' in navigator ? L('等車同搭車先開，電量低過 20% 自動停', 'Only while waiting or riding; pauses under 20% battery') : L('等車同搭車先開；呢部機睇唔到電量，電量低記得自己熄', 'Only while waiting or riding; this device can’t report battery, so turn it off when low'))}</small></span><div class="seg">${[['auto', '自動', 'Auto'], ['off', '關', 'Off']].map(([v, zh, en]) => `<button type="button" data-a="awake" data-v="${v}" aria-pressed="${S.set.awake === v}">${L(zh, en)}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('自動更新路線資料（約 8 MB）', 'Auto-update route data (~8 MB)')}<small class="set-s">${L('上次更新：', 'Last updated: ')}${store.get('dbTime', 0) ? new Date(store.get('dbTime', 0)).toLocaleDateString('zh-HK', {timeZone: 'Asia/Hong_Kong'}) + ' ' + hhmm(store.get('dbTime', 0)) : '—'}${S.set.data === 'wifi' && !('connection' in navigator) ? L(' · 呢部機分唔到 Wi-Fi，所以唔會自動更新；用緊 Wi-Fi 時撳「而家更新」', ' · this device can’t tell Wi-Fi apart, so no auto-update; tap “Update now” on Wi-Fi') : ''}</small></span><div class="seg">${[['auto', '每日', 'Daily'], ['wifi', '只限 Wi-Fi', 'Wi-Fi only'], ['manual', '手動', 'Manual']].filter(([v]) => v !== 'wifi' || 'connection' in navigator || S.set.data === 'wifi').map(([v, zh, en]) => `<button type="button" data-a="data" data-v="${v}" aria-pressed="${S.set.data === v}">${L(zh, en)}</button>`).join('')}</div></div>
    <div class="set-r"><span>${L('App 版本', 'App version')}<small class="set-s">${L(`而家用緊第 ${APP_VER} 版`, `You’re on v${APP_VER}`)}</small></span><button class="btn-d sm" data-a="ver" type="button">${L('檢查更新', 'Check for update')}</button></div>
    <div class="set-r"><span>${L('路線資料', 'Route data')}</span><div class="sh-inline"><button class="btn-d sm" data-a="upd" type="button">${L('而家更新', 'Update now')}</button><button class="btn-d sm" data-a="clear" type="button">${L('清除重下載', 'Reset')}</button></div></div>
    <p class="hint">${L('裝喺主畫面用效果最好：iPhone 用 Safari 撳「分享」→「加至主畫面」。通知、落車提示同螢幕常亮，只喺 app 開住嗰陣有效。', 'Best installed: in Safari tap Share → Add to Home Screen. Alerts and keep-awake work while the app is open.')} ${L('iPhone 鎖咗機唔會響提示，可以喺倒數畫面撳「加入行事曆提醒」。', 'iPhone won’t alert while locked — use “Add calendar alarms” on the countdown.')}</p>`;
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
  if (!favs.size) { el.innerHTML = `<p class="hint">${L('喺「附近」或者路線頁撳 ☆，常用路線就會喺度出現，唔使喺附近都睇到到站時間。', 'Tap ☆ on Nearby or a route page to pin it here.')}</p>`; return; }
  if (Date.now() - favAt > 25000) {
    favAt = Date.now();
    const memo = cycle();
    await Promise.all([...favs].map(async ([id, d]) => {
      try {
        if (d.kind === 'bus') {
          const srcs = Array.isArray(d.srcs) && d.srcs.length ? d.srcs : [{co: d.co, stop: d.stop, seq: d.seq, key: d.key}];
          const res = await Promise.all(srcs.map(s => { const r = S.DB.routeList[s.key || d.key]; return r ? etaFor(memo, s.co, r, s.stop, s.seq) : {list: []}; }));
          favEta.set(id, res.flatMap(x => x.list).sort((a, b) => a.t - b.t).filter((e, i, a) => !i || e.t - a[i - 1].t > 45000));
        }
        else if (d.kind === 'mtr') { const rows = await mtrBoard(memo, d.sta, [d.line]); favEta.set(id, rows.find(x => x.dir === d.dir && x.dest === d.dest)?.etas || []); }
        else if (d.kind === 'lrt') { const rows = await lrtBoard(memo, d.stop); favEta.set(id, rows.find(x => x.route === d.route && x.dest?.zh === d.dest?.zh)?.etas || []); }
      } catch {}
    }));
  }
  const entries = [...favs].filter(([, d]) => d && typeof d === 'object');
  if (favSort === 'near' && S.here) entries.sort((a, b) => favDist(a[1]) - favDist(b[1]) || (b[1].at || 0) - (a[1].at || 0));
  else entries.sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  el.innerHTML = entries.map(([id, d]) => {
    const r = d.kind === 'bus' ? S.DB.routeList[d.key] : null;
    const tiles = d.kind === 'mtr' ? lineTiles(d.line) : d.kind === 'lrt' ? lrtTiles(d.route) : tilesFor(r);
    const title = d.kind === 'mtr' ? L('往 ', 'To ') + stopName(d.dest) : L('往 ', 'To ') + nm(d.kind === 'lrt' ? d.dest : r?.dest);
    const dm = fmtDist(favDist(d));
    const sub = (d.kind === 'mtr' ? lineName(d.line) + ' · ' + stopName(d.sta) : stopName(d.stop)) + (dm ? ' · ' + dm : '');
    const l = (favEta.get(id) || []).filter(e => mins(e.t) >= 0);
    const rev = d.kind === 'bus' && reverseOf(d) ? `<button class="rev" type="button" data-a="rev" data-fid="${esc(id)}" aria-label="${L('睇回程', 'Return trip')}">⇄ ${L('回程', 'Return')}</button>` : '';
    return `<div class="row fav-row" data-fid="${esc(id)}" role="button" tabindex="0">${tiles}<div class="dst"><b>${esc(title)}</b><small>${esc(sub)}</small>${rev}</div>
      <div class="eta">${l.length ? `<div class="big${l[0].sched ? ' sched' : ''}">${flaps(mins(l[0].t) <= 0 ? L('即將', 'Now') : mins(l[0].t) >= 60 ? hhmm(l[0].t) : String(mins(l[0].t)).padStart(2, '0'), 'fv' + id)}${mins(l[0].t) > 0 && mins(l[0].t) < 60 ? `<span class="u">${L('分', 'min')}</span>` : ''}</div>${l[1] ? `<small>${L('之後 ', 'then ')}${mins(l[1].t) >= 60 ? hhmm(l[1].t) : mins(l[1].t) + L(' 分', ' min')}</small>` : ''}` : `<span class="none">${L('暫無班次', 'No service')}</span>`}</div>
      <button class="star" type="button" data-unfav="${esc(id)}" aria-pressed="true" aria-label="${L('取消常用', 'Unpin')}">${icon.star(true)}</button></div>`;
  }).join('');
}
function pickPlace(title, done){
  openSheet(`<h2 class="sh-title">${esc(title)}</h2><div class="search">${icon.search}<input id="pp" type="search" autocomplete="off" placeholder="${L('搜尋地方、大廈或者車站', 'Search a place, building or stop')}"><div class="results" id="ppR"></div></div>
    ${S.here ? `<button class="btn-d big" id="ppHere" type="button">${icon.gps}<span>${L('用而家嘅位置', 'Use current location')}</span></button>` : ''}`, card => {
    attachPicker(card.querySelector('#pp'), card.querySelector('#ppR'), p => { closeSheet(); done(p); }, {places: true});
    card.querySelector('#ppHere')?.addEventListener('click', () => { closeSheet(); done({lat: S.here.lat, lng: S.here.lng, label: S.here.mode === 'gps' ? L('我嘅位置', 'My location') : S.here.label}); });
    setTimeout(() => card.querySelector('#pp').focus(), 80);
  });
}
function onClick(e){
  const b = e.target.closest('[data-a],[data-unfav],[data-fid]'); if (!b) return;
  if (b.dataset.unfav) { e.stopPropagation(); toggleFav(b.dataset.unfav); return; }
  if (b.dataset.a === 'rev') { e.stopPropagation(); const d = favs.get(b.dataset.fid), x = d && reverseOf(d); if (x) openRoute(x.key, x.stop); else toast(L('搵唔到回程方向', 'No return direction found')); return; }
  if (b.dataset.fid && !b.dataset.a) {
    const d = favs.get(b.dataset.fid);
    const rk = d && findFavRouteKey(d);
    if (rk) openRoute(rk, favStopId(d));
    else toast(L('搵唔到呢條路線資料', 'Route details unavailable'));
    return;
  }
  const a = b.dataset.a, k = b.dataset.k;
  const get = placeByKey;
  if (a === 'set') pickPlace(L('設定地點', 'Set place'), p => { const v = {lat: p.lat, lng: p.lng, label: p.label}; if (k === 'home') places.home = v; else if (k === 'work') places.work = v; else places.custom[+k.slice(1)] = v; savePlaces(); });
  else if (a === 'delPlace') {
    if (k === 'home') places.home = null;
    else if (k === 'work') places.work = null;
    else if (k?.startsWith('c')) places.custom.splice(+k.slice(1), 1);
    savePlaces(); toast(L('已刪除地點', 'Place removed'));
  }
  else if (a === 'add') pickPlace(L('加常用地點', 'Add a place'), p => { places.custom = [...(places.custom || []), {lat: p.lat, lng: p.lng, label: p.label}]; savePlaces(); });
  else if (a === 'favSort') { favSort = b.dataset.v; store.set('favSort', favSort, true); drawFavs(); }
  else if (a === 'fareType') { S.set.fareType = b.dataset.v; saveSettings(); smartAt = 0; emit('fareType', b.dataset.v); drawSettings(); toast(L('已更新車費類別', 'Fare type updated')); }
  else if (a === 'go') { const p = get(k); if (p) planTo({...p}); }
  else if (a === 'smartGo' && smart?.o) startTrip({...toTrip(smart.o, smart.from, smart.t), alts: {from: smart.from, to: smart.t}});
  else if (a === 'smartMore' && smart) planTo({...smart.t}, smart.from);
  else if (a === 'lang') { S.set.lang = b.dataset.v; saveSettings(); location.reload(); }
  else if (a === 'walk') { S.set.walk = +b.dataset.v; saveSettings(); drawSettings(); toast(L('已更新步速', 'Pace updated')); }
  else if (a === 'notif') { if ('Notification' in window) Notification.requestPermission().then(() => drawSettings()); else if (IOS_TAB) toast(L('iPhone 要喺 Safari 撳「分享」→「加至主畫面」，再由主畫面開先可以開通知', 'On iPhone: Safari Share → Add to Home Screen, then open from the Home Screen to enable alerts'), 5000); }
  else if (a === 'clear') { clearData().then(() => location.reload()); }
  else if (a === 'ver') { import('./app.js').then(m => m.checkUpdate(true)); }
  else if (a === 'doorMode') { S.set.doorMode = b.dataset.v; saveSettings(); smartAt = 0; drawSettings(); }
  else if (a === 'lift') { const p = placeByKey(k); if (p) { p.lift = b.dataset.v === 'true'; savePlaces(); } }
  else if (a === 'door') { S.set.door = +b.dataset.v; saveSettings(); smartAt = 0; drawSettings(); toast(L('已更新出門預留時間', 'Updated')); }
  else if (a === 'learn') { S.set.learn = b.dataset.v; saveSettings(); scheduleHabitNotifs(); smartAt = 0; draw(true); }
  else if (a === 'forget') { clearHabits(); scheduleHabitNotifs(); smartAt = 0; draw(true); toast(L('已清除通勤紀錄', 'Commute history cleared')); }
  else if (a === 'awake') { S.set.awake = b.dataset.v; saveSettings(); drawSettings(); }
  else if (a === 'text') { S.set.text = b.dataset.v; saveSettings(); applyTextSize(); drawSettings(); }
  else if (a === 'data') { S.set.data = b.dataset.v; saveSettings(); drawSettings(); }
  else if (a === 'upd') {
    if (onCellular() && !confirmCell) { confirmCell = true; toast(L('你似乎用緊流動數據，要用約 8 MB；再撳一次確認', 'You seem to be on mobile data (~8 MB) — tap again to confirm'), 4500); return; }
    b.disabled = true; b.textContent = L('更新緊…', 'Updating…');
    refreshDb(true).then(r => { toast(r === 'same' ? L('已經係最新', 'Already up to date') : L('已更新，下次開 app 生效', 'Updated — takes effect next launch')); drawSettings(); }).catch(() => { toast(L('更新失敗，請檢查網絡', 'Update failed — check connection')); drawSettings(); });
  }
}
