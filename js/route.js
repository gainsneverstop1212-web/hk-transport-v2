// 港住走 · 路線搜尋 + 路線詳情
import {S, $, esc, store, L, nm, now, doorMin, reachMin, goText, mins, hhmm, routeTiles, lineTiles, lrtTiles, lrtColor, tilesFor, LINES, coTag, coName, lineName, lineColor, darkText, stopLoc, stopName,
  coColor, routeLabel, dist, walkMin, serviceInfo, stopServiceInfo, rideMin, roadF, cumTimes, fareAt, legFare, adjustFare, money, FERRY, icon, toast, stopsWithin,
  isSpecialSvc, nextDepAfter, variantNote, routeVariants, gmbDesc} from './core.js';
import {cycle, etaFor, mtrBoard, lrtBoard, ttEst} from './eta.js';
import {holding, openPage, starBtn, toggleFav, isFav, on, openSheet, closeSheet, addLayer, back} from './ui.js';
import {makeMap, pin, youIcon, roadPath} from './map.js';
import {isRoad, jamMin, loadTraffic} from './traffic.js';
import {startTrip, rideSheet} from './trip.js';
import {planTo} from './plan.js';

const FILTERS = [['all', '全部', 'All', null], ['bus', '巴士', 'Bus', ['kmb', 'ctb', 'nlb', 'lrtfeeder']], ['gmb', '小巴', 'Minibus', ['gmb']],
  ['mtr', '港鐵', 'MTR', ['mtr']], ['lrt', '輕鐵', 'Light Rail', ['lightRail']], ['tram', '電車', 'Tram', ['tram']], ['ferry', '渡輪', 'Ferry', [...FERRY]]];
const PICK = new Set(['mtr', 'lrt', 'tram', 'ferry']);              // 呢幾類直接揀路線，唔使打字
const TYPED = co => co !== 'mtr' && co !== 'tram' && !FERRY.has(co);          // 鍵盤只搜尋巴士、小巴、輕鐵號碼
let q = '', filt = 'all';
const natural = (a, b) => a.localeCompare(b, 'en', {numeric: true});
const saveRouteState = () => { try { sessionStorage.setItem('hkgo:routeState', JSON.stringify({q, filt})); } catch {} };

export function initRoute(){
  try {
    const st = JSON.parse(sessionStorage.getItem('hkgo:routeState') || 'null');
    if (st) { q = String(st.q || '').slice(0, 6); if (FILTERS.some(x => x[0] === st.filt)) filt = st.filt; }
  } catch {}
  const v = $('v-route');
  v.innerHTML = `<div class="wrap route-shell">
    <div class="route-main">
      <div class="chips" id="rFilt">${FILTERS.map(([k, zh, en]) => `<button class="chip" type="button" data-f="${k}">${L(zh, en)}</button>`).join('')}</div>
      <div class="rq" id="rq"><div class="rq-disp" id="rqDisp" aria-live="polite"></div><button class="btn-d sm rq-show" id="rqKb" type="button">${L('收起鍵盤', 'Hide keypad')}</button><button class="btn-d sm" id="rqClr" type="button">${L('清除', 'Clear')}</button></div>
      <div id="rList" class="rlist"></div>
    </div>
    <div class="keypad" id="keypad" aria-label="${L('路線鍵盤', 'Route keypad')}"><div class="kp-num"></div><div class="kp-let"></div></div>
  </div>`;
  const nums = '123456789'.split('');
  $('keypad').querySelector('.kp-num').innerHTML = [...nums, 'del', '0', 'go'].map(k => k === 'go' ? `<span class="kp-x"></span>`
    : `<button type="button" data-k="${k}" aria-label="${k === 'del' ? L('刪除', 'Delete') : k}">${k === 'del' ? '<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h12v12H9l-6-6zM12 9.500l5 5m0-5-5 5" stroke="currentColor" stroke-width="1.900" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>' : k}</button>`).join('');
  const syncKbBtn = () => {
    const hidden = v.classList.contains('kp-hide');
    $('rqKb').textContent = hidden ? L('鍵盤', 'Keypad') : L('收起鍵盤', 'Hide keypad');
    $('rqKb').setAttribute('aria-expanded', String(!hidden));
  };
  const showKp = () => { v.classList.remove('kp-hide'); syncKbBtn(); };
  const toggleKp = () => { v.classList.toggle('kp-hide'); syncKbBtn(); };
  $('rFilt').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; filt = b.dataset.f; saveRouteState(); draw(); window.scrollTo(0, 0); };
  $('rqClr').onclick = () => { q = ''; saveRouteState(); showKp(); draw(); };
  $('rqKb').onclick = toggleKp; $('rqDisp').onclick = showKp;
  syncKbBtn();
  let lastY = 0;
  window.addEventListener('scroll', () => {
    if (v.hidden || innerWidth >= 780) return;
    const y = window.scrollY;
    if (y > 40 && y > lastY + 4) { v.classList.add('kp-hide'); syncKbBtn(); }
    else if (y < 12) showKp();
    lastY = y;
  }, {passive: true});
  $('keypad').onclick = e => {
    const b = e.target.closest('button[data-k]'); if (!b || b.disabled) return;
    const k = b.dataset.k;
    q = k === 'del' ? q.slice(0, -1) : (q + k).slice(0, 6);
    saveRouteState();
    draw();
    if (window.scrollY > 0) window.scrollTo(0, 0);
    // 號碼已經打齊（後面冇得再打）：收起鍵盤，騰位俾結果
    if (k !== 'del' && innerWidth < 780 && !$('keypad').querySelector('[data-k]:not([data-k=del]):not(:disabled)')) { v.classList.add('kp-hide'); syncKbBtn(); }
  };
  // 桌面版支援直接用實體鍵盤打路線號碼（0-9、A-Z、Backspace、Escape）
  window.addEventListener('keydown', e => {
    if (v.hidden || PICK.has(filt) || !$('sheet').hidden || document.body.classList.contains('paged') || document.body.classList.contains('tripping')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'Backspace') { if (q) { e.preventDefault(); q = q.slice(0, -1); saveRouteState(); draw(); if (window.scrollY > 0) window.scrollTo(0, 0); } return; }
    if (e.key === 'Escape') { if (q) { e.preventDefault(); q = ''; saveRouteState(); draw(); if (window.scrollY > 0) window.scrollTo(0, 0); } return; }
    if (/^[0-9a-zA-Z]$/.test(e.key)) {
      const k = e.key.toUpperCase();
      const btn = $('keypad').querySelector(`button[data-k="${CSS.escape(k)}"]:not(:disabled)`);
      if (btn) { e.preventDefault(); q = (q + k).slice(0, 6); saveRouteState(); draw(); if (window.scrollY > 0) window.scrollTo(0, 0); }
    }
  });
  $('rList').onclick = e => {
    const j = e.target.closest('[data-jump]');
    if (j) { filt = j.dataset.jump; saveRouteState(); draw(); setTimeout(() => document.getElementById('ln-' + j.dataset.line)?.scrollIntoView({block: 'start', behavior: 'smooth'}), 40); return; }
    const ns = e.target.closest('[data-sta]');
    if (ns) { stationSheet(ns.dataset.sta, ns.dataset.co); return; }
    const b = e.target.closest('[data-key]'); if (b) openRoute(b.dataset.key, null, b.dataset.extra ? b.dataset.extra.split('\t') : null);
  };
  draw();
}
const allowed = co => { const f = FILTERS.find(x => x[0] === filt)[3]; return !f || f.includes(co); };
const entriesOf = test => Object.entries(S.DB.routeList).filter(([, r]) => test(r));
// 同一條綫／路線嘅每個方向（相同起點終點只留一個，正常班次排先）
function directions(list){
  const m = new Map();
  for (const [k, r] of list.sort((a, b) => String(a[1].serviceType).localeCompare(String(b[1].serviceType)))) {
    const sig = r.orig.zh + '>' + r.dest.zh;
    if (!m.has(sig)) m.set(sig, [k, r]);
  }
  return [...m.values()];
}
const dirBtn = ([k, r]) => `<button class="dirb" type="button" data-key="${esc(k)}"><b>${L('往', 'To')} ${esc(nm(r.dest))}</b><small>${L('由 ', 'From ')}${esc(nm(r.orig))}${isSpecialSvc(r) ? ' · ' + L('特別班', 'Special') : ''}</small></button>`;
/* ---------- 港鐵、輕鐵：彩色綫路卡 ---------- */
const mtrLinesAt = id => [...new Set((S.IDX.get(id) || []).filter(e => e.co === 'mtr').map(e => S.DB.routeList[e.key].route))];
const nearCo = (id, co, r = 260) => { const p = stopLoc(id); return p ? stopsWithin(p, r).filter(x => x.id !== id && (S.IDX.get(x.id) || []).some(e => e.co === co)) : []; };
// 轉乘標記：其他港鐵綫（同站）＋ 附近嘅輕鐵／港鐵站
function xferBadges(id, co, self){
  const out = [];
  if (co === 'mtr') {
    for (const c of mtrLinesAt(id)) if (c !== self) out.push(`<span class="xb" style="--c:${lineColor(c)}"${darkText(c) ? ' data-dark' : ''}>${esc(lineName(c).replace(/綫$/, ''))}</span>`);
    if (nearCo(id, 'lightRail').length) out.push(`<span class="xb lrb">${L('輕鐵', 'LR')}</span>`);
  } else if (co === 'lightRail') {
    const m = nearCo(id, 'mtr')[0];
    if (m) for (const c of mtrLinesAt(m.id)) out.push(`<span class="xb" style="--c:${lineColor(c)}"${darkText(c) ? ' data-dark' : ''}>${L('港鐵', 'MTR')} ${esc(lineName(c).replace(/綫$/, ''))}</span>`);
  }
  return out.join('');
}
const longest = list => list.reduce((a, b) => (b[1].stops[b[1].co[0]]?.length || 0) > (a[1].stops[a[1].co[0]]?.length || 0) ? b : a);
// 綫路縮圖：每個站一粒點，轉乘站用白圈
function strip(r, co){
  const st = r.stops[co] || [];
  const dots = st.map(id => { const x = co === 'mtr' ? mtrLinesAt(id).length > 1 || nearCo(id, 'lightRail').length : nearCo(id, 'mtr').length; return `<i class="${x ? 'x' : ''}" title="${esc(stopName(id))}"></i>`; }).join('');
  return `<div class="strip" aria-hidden="true"><div class="strip-d">${dots}</div><div class="strip-t"><span>${esc(stopName(st[0]))}</span><span>${esc(stopName(st[st.length - 1]))}</span></div></div>`;
}
const endMin = (r, co) => { const c = cumTimes(r, co); return Math.round(c[c.length - 1] || 0); };
// 同一個終點有幾個方向（例如東鐵由羅湖／落馬洲往金鐘）：加註起點
const dupDest = dirs => { const c = new Map(); for (const [, r] of dirs) c.set(nm(r.dest), (c.get(nm(r.dest)) || 0) + 1); return r => c.get(nm(r.dest)) > 1; };
const dirPill = (dup) => ([k, r]) => `<button class="dirp" type="button" data-key="${esc(k)}"><span class="dp-a" aria-hidden="true">→</span><span><b>${L('往', 'To')} ${esc(nm(r.dest))}</b>${dup(r) ? `<small class="from">${L('由 ', 'from ')}${esc(nm(r.orig))}</small>` : ''}${isSpecialSvc(r) ? `<small>${L('特別班', 'Special')}</small>` : ''}</span></button>`;
function nearestRail(co){
  if (!S.here) return null;
  const n = stopsWithin(S.here, 3000).find(x => (S.IDX.get(x.id) || []).some(e => e.co === co));
  return n ? {...n, walk: walkMin(n.d)} : null;
}
function railHero(co){
  const n = nearestRail(co), lines = co === 'mtr' ? mtrLinesAt(n?.id) : [];
  const title = co === 'mtr' ? L(`港鐵 · ${Object.keys(LINES).filter(c => S.NUMS.has(c)).length} 條綫`, 'MTR lines') : L('輕鐵 · 屯門 · 元朗 · 天水圍', 'Light Rail · Tuen Mun · Yuen Long · Tin Shui Wai');
  return `<div class="rail-hero ${co === 'mtr' ? 'm' : 'l'}"><p class="rh-k">${co === 'mtr' ? 'MTR' : 'LIGHT RAIL'}</p><h2>${title}</h2>
    ${n ? `<button class="near-sta" type="button" data-sta="${esc(n.id)}" data-co="${co}">${icon.pin}<span><b>${L('最近你：', 'Nearest: ')}${esc(stopName(n.id))}${co === 'mtr' ? L('站', '') : ''}</b><small>${Math.round(n.d)} ${L('米 · 步行約', 'm · ~')}${n.walk}${L(' 分鐘', ' min walk')}</small></span><span class="ns-l">${lines.map(c => `<i style="--c:${lineColor(c)}"></i>`).join('')}</span></button>` : `<p class="rh-s">${L('撳一條綫，再揀方向', 'Pick a line, then a direction')}</p>`}</div>`;
}
function mtrPicker(){
  return railHero('mtr') + `<div class="lgrid">` + Object.keys(LINES).map(c => {
    const all = entriesOf(r => r.co[0] === 'mtr' && r.route === c), dirs = directions(all);
    if (!dirs.length) return '';
    const main = longest(dirs)[1], n = main.stops.mtr.length;
    const ends = [...new Set(dirs.map(([, r]) => nm(r.dest)))];
    return `<section class="lcard${darkText(c) ? ' dark' : ''}" id="ln-${c}" style="--c:${lineColor(c)}">
      <header><span class="lc-code">${esc(S.set.lang === 'en' ? c : LINES[c][0].replace(/綫$/, ''))}</span><div class="lc-t"><h3>${esc(lineName(c))}</h3><p>${ends.map(esc).join(' ⇄ ')}</p></div><span class="lc-n"><b>${n}</b>${L('站', ' stns')}<small>${L('全程約 ', '~')}${endMin(main, 'mtr')}${L(' 分鐘', ' min')}</small></span></header>
      ${strip(main, 'mtr')}
      <div class="lc-dirs">${dirs.map(dirPill(dupDest(dirs))).join('')}</div></section>`;
  }).join('') + `</div>`;
}
function lrtPicker(){
  const by = new Map();
  for (const e of entriesOf(r => r.co[0] === 'lightRail')) { const n = e[1].route.replace('*', ''); if (!by.has(n)) by.set(n, []); by.get(n).push(e); }
  return railHero('lightRail') + `<div class="lgrid two">` + [...by.keys()].sort(natural).map(n => {
    const dirs = directions(by.get(n)), main = longest(dirs)[1], st = main.stops.lightRail;
    const circ = dirs.length === 1 && dist(stopLoc(st[0]) || {lat: 0, lng: 0}, stopLoc(st[st.length - 1]) || {lat: 1, lng: 1}) < 400;
    return `<section class="lcard lr" id="ln-${esc(n)}" style="--c:${lrtColor(n)}">
      <header>${lrtTiles(n)}<div class="lc-t"><h3>${esc(nm(main.orig))} ${circ ? '↻' : '⇄'} ${esc(nm(circ ? main.stops && {zh: stopName(st[Math.floor(st.length / 2)]), en: stopName(st[Math.floor(st.length / 2)])} : main.dest))}</h3><p>${st.length} ${L('個站 · 約 ', 'stops · ~')}${endMin(main, 'lightRail')}${L(' 分鐘', ' min')}${circ ? L(' · 循環綫', ' · circular') : ''}</p></div></header>
      ${strip(main, 'lightRail')}
      <div class="lc-dirs">${dirs.map(dirPill(dupDest(dirs))).join('')}</div></section>`;
  }).join('') + `</div>`;
}
function ferryPicker(){
  const by = new Map();
  for (const e of entriesOf(r => FERRY.has(r.co[0]))) { const co = e[1].co[0]; if (!by.has(co)) by.set(co, []); by.get(co).push(e); }
  return [...by].map(([co, list]) => `<section class="linecard ferry"><header><span class="lc-bar" style="--c:${'#4aa3df'}"></span><h3>${esc(coName(co))}</h3></header><div class="dirs">${directions(list).map(dirBtn).join('')}</div></section>`).join('');
}
function tramPicker(){
  const by = new Map();
  for (const e of entriesOf(r => r.co[0] === 'tram')) { if (!by.has(e[1].route)) by.set(e[1].route, []); by.get(e[1].route).push(e); }
  return `<p class="hint">${L('全程一個價錢，落車先俾錢。時間按時間表估。', 'Flat fare, pay when you get off. Times are timetable estimates.')}</p>` + [...by.values()].map(list => { const a = list[0][1]; return `<section class="linecard ferry"><header><span class="lc-bar" style="--c:${coColor('tram')}"></span><h3>${esc(nm(a.orig))} ⇄ ${esc(nm(a.dest))}</h3></header><div class="dirs">${list.map(dirBtn).join('')}</div></section>`; }).join('');
}
function railShortcuts(){
  const lrtN = [...new Set(entriesOf(r => r.co[0] === 'lightRail').map(([, r]) => r.route.replace('*', '')))].sort(natural);
  return `<p class="lbl pad">${L('港鐵', 'MTR')}</p><div class="linegrid">${Object.keys(LINES).filter(c => S.NUMS.has(c)).map(c => `<button type="button" class="lineb" data-jump="mtr" data-line="${c}" style="--c:${lineColor(c)}"><b>${esc(lineName(c))}</b></button>`).join('')}</div>
    <p class="lbl pad">${L('輕鐵', 'Light Rail')}</p><div class="linegrid lrt">${lrtN.map(n => `<button type="button" class="lineb lr" data-jump="lrt" data-line="${esc(n)}" style="--c:${lrtColor(n)}">${esc(n.replace('*', ''))}</button>`).join('')}</div>`;
}
// 條路線離你最近嗰個站有幾遠（同一個位置只計一次）
let nearAt = '', nearMap = new Map();
function nearOf(r){
  if (!S.here) return Infinity;
  const at = S.here.lat.toFixed(3) + S.here.lng.toFixed(3);
  if (at !== nearAt) { nearAt = at; nearMap = new Map(); }
  if (!nearMap.has(r)) { let d = Infinity; for (const id of r.stops[r.co[0]] || []) { const p = stopLoc(id); if (p) d = Math.min(d, dist(S.here, p)); } nearMap.set(r, d); }
  return nearMap.get(r);
}
function draw(){
  for (const b of $('rFilt').children) b.setAttribute('aria-pressed', String(b.dataset.f === filt));
  const picking = PICK.has(filt);
  $('v-route').classList.toggle('picking', picking);
  const list = $('rList');
  if (picking) {
    list.innerHTML = filt === 'mtr' ? mtrPicker() : filt === 'lrt' ? lrtPicker() : filt === 'tram' ? tramPicker() : ferryPicker();
    return;
  }
  $('rqDisp').classList.toggle('s5', q.length >= 5);
  $('rqClr').hidden = !q;
  $('rqDisp').innerHTML = q ? esc(q) : `<span class="ph">${L('輸入路線號碼', 'Type a route')}</span>`;
  const nexts = new Set(), keys = [];
  for (const [num, ks] of S.NUMS) {
    if (!num.toUpperCase().startsWith(q)) continue;
    const okKeys = ks.filter(k => S.DB.routeList[k].co.some(c => allowed(c) && TYPED(c)));
    if (!okKeys.length) continue;
    if (num.length > q.length) nexts.add(num[q.length].toUpperCase());
    if (q) keys.push(...okKeys);
  }
  for (const b of $('keypad').querySelectorAll('.kp-num button[data-k]')) {
    const k = b.dataset.k;
    if (k !== 'del') b.disabled = !nexts.has(k);
  }
  const lets = [...nexts].filter(c => !/[0-9]/.test(c)).sort();
  const kl = $('keypad').querySelector('.kp-let'), key = c => `<button type="button" data-k="${esc(c)}">${esc(c)}</button>`;
  // 第 13 個字母擺去「0」隔籬個空位，四行就放得晒
  const extra = lets.length === 13 ? lets.pop() : '';
  $('keypad').querySelector('.kp-x').innerHTML = extra ? key(extra) : '';
  kl.innerHTML = lets.map(key).join('');
  // 字母多過 4 行：每粒掣矮少少，全部字母同數字鍵一樣高、唔使喺鍵盤入面再碌先搵到（例如「X」）
  const rows = Math.ceil(lets.length / 3);
  kl.style.setProperty('--kh', rows > 4 ? Math.max(34, Math.floor((224 - (rows - 1) * 6) / rows)) + 'px' : '50px');
  if (!q) {
    const rawRec = store.get('recentRoutes', []);
    const rec = (Array.isArray(rawRec) ? rawRec : []).filter(k => S.DB.routeList[k]);
    // 日日查同一條線嘅人：最近睇過擺最頂，唔使再打號碼
    list.innerHTML = (rec.length ? `<p class="lbl pad">${L('最近睇過', 'Recent')}</p>` + rec.slice(0, filt === 'all' ? 4 : 12).map(k => itemHtml(k)).join('') : '') + (filt === 'all' ? railShortcuts() : '') + (rec.length ? '' : `<p class="hint">${L('用鍵盤輸入巴士或者小巴號碼。只會亮起有路線嘅數字同字母。', 'Type a bus or minibus number below. Only keys that lead to a real route light up.')}</p>`);
    return;
  }
  // 次序：號碼完全一樣排先 → 號碼 → 專營巴士（九巴、城巴）先過小巴 → 正常班先過特別班
  // 同一個號碼（例如 1A）全港可以有幾條：近你嘅排先
  const zone = r => { const d = nearOf(r); return d < 1000 ? 0 : d < 3000 ? 1 : 2; };
  const RANK = {kmb: 0, ctb: 0, nlb: 1, lrtfeeder: 1, gmb: 2}, rk = r => RANK[r.co[0]] ?? 3, ex = r => r.route.toUpperCase() === q ? 0 : 1;
  keys.sort((a, b) => { const A = S.DB.routeList[a], B = S.DB.routeList[b]; return ex(A) - ex(B) || natural(A.route.toUpperCase(), B.route.toUpperCase()) || (S.here ? zone(A) - zone(B) : 0) || rk(A) - rk(B) || isSpecialSvc(A) - isSpecialSvc(B) || String(A.serviceType).localeCompare(String(B.serviceType)); });
  // 合併聯營重複路線（例如九巴「觀塘(裕民坊)」同城巴「觀塘 (裕民坊)」只係差個空格），並保留所有聯營 key 俾詳情頁一齊攞班次
  const merged = [], bySig = new Map();
  for (const k of keys) {
    const r = S.DB.routeList[k];
    const sig = `${r.route.toUpperCase()}|${norm(r.orig?.zh)}|${norm(r.dest?.zh)}|${r.serviceType}`;
    const hit = bySig.get(sig);
    if (hit) {
      for (const c of r.co) if (!hit.cos.includes(c)) hit.cos.push(c);
      if (!hit.extra.includes(k)) hit.extra.push(k);
      continue;
    }
    const item = {k, cos: [...r.co], extra: []};
    bySig.set(sig, item);
    merged.push(item);
  }
  list.innerHTML = merged.slice(0, 80).map(x => itemHtml(x.k, x.cos, x.extra)).join('') || `<p class="hint">${L('冇呢條路線', 'No such route')}</p>`;
}
function itemHtml(k, cos, extra){
  const r = S.DB.routeList[k];
  const listCo = Array.isArray(cos) ? cos : r.co;
  const exAttr = Array.isArray(extra) && extra.length ? ` data-extra="${esc(extra.join('\t'))}"` : '';
  const special = isSpecialSvc(r) ? `<em>${L('特別班', 'Special')}</em>` : '';
  // 小巴有幾款班次（例如 43 早上唔經嘉和里山路）：寫明時間同分別，唔使撳入去估
  const vn = variantNote(r), d = Array.isArray(cos) ? nearOf(r) : Infinity;
  return `<button class="ritem" type="button" data-key="${esc(k)}"${exAttr}>${tilesFor(r)}
    <span class="ri-t"><b>${esc(nm(r.dest))}</b><small>${L('由 ', 'From ')}${esc(nm(r.orig))}${d < 1000 ? L(` · 離你 ${Math.max(10, Math.round(d / 10) * 10)} 米`, ` · ${Math.max(10, Math.round(d / 10) * 10)} m away`) : ''}</small>${vn ? `<small class="ri-v">${esc(L(vn.zh, vn.en))}</small>` : ''}</span>
    <span class="ri-c">${listCo.map(coTag).join(' ')}${special}</span></button>`;
}

/* ---------- 車站到站板（港鐵／輕鐵） ---------- */
function railKeyFor(id, co, row){
  for (const e of S.IDX.get(id) || []) {
    if (e.co !== co) continue;
    const r = S.DB.routeList[e.key], st = r.stops[co];
    if (e.seq >= st.length - 1) continue;
    if (co === 'mtr') { if (r.route !== row.line) continue; if (row.dir && !(r.bound.mtr || '').startsWith(row.dir === 'UP' ? 'U' : 'D')) continue; if (row.dest && !st.slice(e.seq + 1).includes(row.dest)) continue; }
    else { if (r.route.replace('*', '') !== String(row.route).replace('*', '')) continue; if (row.dest && r.dest.zh !== row.dest.zh && !st.slice(e.seq + 1).some(x => S.DB.stopList[x]?.name.zh === row.dest.zh)) continue; }
    return e.key;
  }
  return null;
}
export function stationSheet(id, co){
  const lines = co === 'mtr' ? mtrLinesAt(id) : [];
  openSheet(`<div class="sh-head sta"><span class="sta-dots">${co === 'mtr' ? lines.map(c => `<i style="--c:${lineColor(c)}"></i>`).join('') : `<i style="--c:${lrtColor('')}"></i>`}</span><div><b>${esc(stopName(id))}${co === 'mtr' ? L('站', ' Station') : ''}</b><small>${co === 'mtr' ? lines.map(lineName).map(esc).join(' · ') : L('輕鐵站', 'Light Rail stop')}</small></div></div>
    <div id="stBoard" class="sta-board"><div class="skel"></div><div class="skel"></div></div>`, async card => {
    const memo = cycle();
    const rows = co === 'mtr' ? await mtrBoard(memo, id, lines) : await lrtBoard(memo, id);
    const box = card.querySelector('#stBoard'); if (!box) return;
    box.innerHTML = rows.map((row, i) => {
      const l = row.etas.filter(e => mins(e.t) >= 0);
      const dest = co === 'mtr' ? (row.dest ? stopName(row.dest) : lineName(row.line)) : nm(row.dest);
      return `<button class="sta-row" type="button" data-i="${i}">${co === 'mtr' ? lineTiles(row.line) : row.route ? lrtTiles(row.route) : ''}
        <span class="sr-t"><b>${L('往', 'To')} ${esc(dest || '')}</b><small>${row.plat ? L(`${esc(row.plat)} 號月台`, `Platform ${esc(row.plat)}`) : esc(row.note || '')}</small></span>
        <span class="sr-e">${l.length ? l.slice(0, 3).map((e, k) => `<b class="${k ? 'n' : ''}">${mins(e.t) <= 0 ? L('即將', 'now') : mins(e.t)}</b>`).join('') + `<small>${L('分鐘', 'min')}</small>` : `<span class="none">${esc(row.note || (row.err ? L('暫時攞唔到', 'Unavailable') : L('暫無班次', 'No trains')))}</span>`}</span></button>`;
    }).join('') || `<p class="hint">${L('暫無資料', 'No data')}</p>`;
    box.onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; const k = railKeyFor(id, co, rows[+b.dataset.i]); if (!k) { toast(L('搵唔到呢個方向嘅路線', 'Direction not found')); return; } closeSheet(() => openRoute(k, id)); };
  });
}

/* ---------- 對頭線：名稱寬鬆比較，唔啱就用頭尾站位置配對 ---------- */
const norm = s => String(s || '').replace(/[\s()（）,，.\-]/g, '').toLowerCase();
function findOpposite(key, r, co){
  const st = r.stops[co] || [], a0 = stopLoc(st[0]), a1 = stopLoc(st[st.length - 1]);
  let best = null, bestScore = Infinity;
  for (const [k, x] of Object.entries(S.DB.routeList)) {
    if (k === key || x.route !== r.route || x.co[0] !== r.co[0]) continue;
    const xs = x.stops[x.co[0]] || [];
    let score = String(x.serviceType) === String(r.serviceType) ? 0 : 50;
    if (norm(x.orig.zh) === norm(r.dest.zh) && norm(x.dest.zh) === norm(r.orig.zh)) score += 0;
    else {
      const b0 = stopLoc(xs[0]), b1 = stopLoc(xs[xs.length - 1]);
      if (!a0 || !a1 || !b0 || !b1) continue;
      const d = dist(b0, a1) + dist(b1, a0);
      if (d > 1200 || (dist(a0, a1) < 300 && dist(b0, b1) < 300)) continue;    // 循環線冇對頭
      if (r.bound[co] && x.bound[x.co[0]] === r.bound[co]) continue;
      score += 10 + d / 100;
    }
    if (score < bestScore) { bestScore = score; best = [k, x]; }
  }
  return best;
}

/* ---------- 路線詳情 ---------- */
// 對頭線冇同一個站：揀返附近對面馬路嗰個
function nearStop(x, id){
  const p = stopLoc(id), st = x.stops[x.co[0]] || []; let b = null, bd = 400;
  for (const k of st) { const q = stopLoc(k), d = p && q ? dist(p, q) : 9e9; if (d < bd) { bd = d; b = k; } }
  return b;
}
export function openRoute(key, focusStop, extraKeys){
  const r = S.DB.routeList[key]; if (!r) return;
  const rec = (Array.isArray(store.get('recentRoutes', [])) ? store.get('recentRoutes', []) : []).filter(x => x !== key); rec.unshift(key); store.set('recentRoutes', rec.slice(0, 12)); if (!q) draw();
  const extras = Array.isArray(extraKeys) ? extraKeys.filter(ek => ek && ek !== key && S.DB.routeList[ek]) : [];
  const allCos = [...new Set([...r.co, ...extras.flatMap(ek => S.DB.routeList[ek].co || [])])];
  const co = r.co.find(c => r.stops[c]?.length) || r.co[0], stops = r.stops[co];
  let sel = focusStop ? stops.indexOf(focusStop) : -1;
  if (sel < 0 && focusStop) for (const c of r.co) { const i = (r.stops[c] || []).indexOf(focusStop); if (i >= 0) sel = i; }
  if (sel < 0 && S.here) { let best = 1500; stops.forEach((id, i) => { const d = dist(S.here, stopLoc(id) || S.here); if (d < best && i < stops.length - 1) { best = d; sel = i; } }); }
  const nearest = sel;                         // 只係標示最近嘅站，唔會自動當上車站
  let early = false, board = null, alight = null, etas = null, timer = null, map = null, line = null;
  const si = serviceInfo(r), mtr = co === 'mtr', rail = mtr || co === 'lightRail';
  const col = mtr ? lineColor(r.route) : co === 'lightRail' ? lrtColor(r.route) : null, dark = mtr ? darkText(r.route) : co === 'lightRail' && ['615', '705', '614P', '614'].includes(r.route.replace('*', ''));
  const opp = findOpposite(key, r, co);
  // 小巴同一條線嘅其他班次（例如早上特別班）
  const vars = routeVariants(r), vnote = vars ? variantNote(r) : null;
  // 港鐵／輕鐵：同一條綫嘅所有方向（支綫都計埋），做成方向切換
  const sibs = rail ? directions(entriesOf(x => x.co[0] === co && x.route.replace('*', '') === r.route.replace('*', ''))) : opp ? [[key, r], opp] : [];
  const pg = openPage('route-page' + (rail ? ' railpg' : ''));
  if (col) pg.style.setProperty('--c', col);
  const title = rail ? (mtr ? lineName(r.route) : L(`輕鐵 ${r.route.replace('*', '')} 綫`, `Light Rail ${r.route.replace('*', '')}`)) : '';
  const apx = si?.approx ? '≈' : '';
  pg.innerHTML = `<header class="pg-h"><button class="round" data-back type="button" aria-label="${L('返回', 'Back')}">${icon.back}</button><b>${rail ? esc(title) : esc(routeLabel(r))} ${L('往', 'to')} ${esc(nm(r.dest))}</b></header>
    <div class="wrap route-grid"><div class="route-info">
      <div class="rh">${tilesFor(r)}<div><h1>${rail ? esc(title) : esc(nm(r.dest))}</h1><p>${rail ? `${L('往', 'To')} ${esc(nm(r.dest))}` : `${L('由 ', 'From ')}${esc(nm(r.orig))}`} · ${allCos.map(coName).join(' + ')}</p></div></div>
      ${sibs.length > 1 ? `<div class="rb-dirs seg" role="group" aria-label="${L('方向', 'Direction')}">${(() => { const dup = dupDest(sibs); return sibs.map(([k, x]) => `<button type="button" data-dir="${esc(k)}" aria-pressed="${k === key}">${dup(x) ? `<small>${L(`由${esc(nm(x.orig))}`, `From ${esc(nm(x.orig))}`)}</small>` : ''}${L('往', 'To ')}${esc(nm(x.dest))}</button>`).join(''); })()}</div>` : ''}
      <section class="card nx" id="nx" aria-label="${L('幾時到', 'Next arrivals')}"></section>
      <div class="facts">
        ${si?.hw ? `<span class="fact">${L(`而家約 <b>${si.hw}</b> 分鐘一班`, `Every ~<b>${si.hw}</b> min now`)}</span>` : ''}
        ${si ? `<span class="fact">${L('頭班', 'First')} <b>${apx}${si.first}</b></span><span class="fact">${L('尾班', 'Last')} <b>${apx}${si.overnight ? L('翌日 ', '+1 ') : ''}${si.last}</b></span>` : ''}
        ${rail || r.jt ? `<span class="fact">${L(`全程約 <b>${rail ? endMin(r, co) : r.jt}</b> 分鐘`, `~<b>${rail ? endMin(r, co) : r.jt}</b> min end to end`)}</span>` : ''}
        <span class="fact"><b>${stops.length}</b> ${L('個站', 'stops')}</span>
        ${isSpecialSvc(r) ? `<span class="fact warn">${L('特別班次', 'Special service')}</span>` : ''}
        ${vars && isSpecialSvc(r) ? `<span class="fact">${L('呢款班次：', 'This service: ')}${esc(L(vnote?.zh || '', vnote?.en || ''))}</span>` : ''}
        <span class="fact" id="gmbDesc" hidden></span>
        ${vars ? vars.filter(([k]) => k !== key).map(([k, x]) => { const n = variantNote(x); return `<button class="chip sm" type="button" data-var="${esc(k)}">${L('另有班次：', 'Also: ')}${esc(n ? L(n.zh, n.en) : L('其他班次', 'Other service'))}${icon.chev}</button>`; }).join('') : ''}
      </div></div>
      <div class="route-map"><div class="rmap" id="rmap"></div><p class="map-est" id="mapEst" hidden>${L('巴士位置按到站時間估算，唔係 GPS。', 'Bus positions are estimated from arrival times, not GPS.')}</p></div>
      <div class="route-list"><p class="lbl pad">${L('撳一個站睇幾時到，再揀上車同落車站', 'Tap a stop for arrivals, then pick where you get on and off')}</p>
      <ol class="stops${rail ? ' rail' : ''}" id="stops"></ol></div>
    </div>
    <div class="tripbar" id="tripbar" hidden></div>`;
  pg.addEventListener('scroll', () => pg.querySelector('.pg-h').classList.toggle('stuck', pg.scrollTop > 90), {passive: true});
  pg.querySelector('[data-back]').onclick = () => pg.close();
  pg.querySelectorAll('[data-var]').forEach(b => b.addEventListener('click', e => { const k = e.currentTarget.dataset.var, st = sel >= 0 ? stops[sel] : focusStop; pg.close(() => openRoute(k, st)); }));
  // 官方班次說明（例如「正常班次 (不經嘉和里山路)」「早上特別班次」）
  gmbDesc(r).then(d => { const el = pg.querySelector('#gmbDesc'), t = d && L(d.zh, d.en); if (el && t && vars) { el.textContent = L('官方：', 'Official: ') + t; el.hidden = false; } });
  pg.querySelector('.rb-dirs')?.addEventListener('click', e => {
    const b = e.target.closest('[data-dir]'); if (!b || b.dataset.dir === key) return;
    const id = sel >= 0 ? stops[sel] : null, nx = S.DB.routeList[b.dataset.dir], keep = id && nx.stops[co]?.includes(id) ? id : null;
    pg.close(() => openRoute(b.dataset.dir, keep || (id ? nearStop(nx, id) : null)));
  });
  pg.addEventListener('close', () => clearInterval(timer));
  // 最上面先答「幾時到」：揀咗嘅站（預設係最近你嗰個）
  const toList = () => (pg.querySelector(`li[data-i="${sel}"]`) || list).scrollIntoView({block: sel >= 0 ? 'center' : 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth'});
  pg.querySelector('#nx').onclick = e => {
    if (e.target.closest('[data-nxlist]')) toList();
    else if (e.target.closest('[data-fav]') && sel >= 0) { const {fid, desc} = favSpec(stops[sel], sel); toggleFav(fid, desc); paint(); }
    else if (e.target.closest('[data-nxgo]') && sel >= 0) begin(sel, null);
  };
  const walkTo = i => S.here ? walkMin(dist(S.here, stopLoc(stops[i]))) : 0;
  const kmTo = m => m >= 1000 ? L(`${(m / 1000).toFixed(1)} 公里`, `${(m / 1000).toFixed(1)} km`) : L(`${Math.round(m)} 米`, `${Math.round(m)} m`);
  // 個站遠過 3 公里：唔可以叫人「行 428 分鐘」，先問想點
  const begin = (b, a) => {
    const d = S.here ? dist(S.here, stopLoc(stops[b]) || S.here) : 0; if (d < 3000) return begin1(b, a, S.here);
    openSheet(`<h2 class="sh-title">${L(`${esc(stopName(stops[b]))} 離你 ${kmTo(d)}`, `${esc(stopName(stops[b]))} is ${kmTo(d)} away`)}</h2><p class="hint">${L('行路去唔到。可以計埋點搭車去呢個站，或者淨係倒數架車幾時到站。', 'Too far to walk. Plan how to get there, or just count down to the arrival at that stop.')}</p>
      <div class="sh-btns"><button class="btn-y big" id="farPlan" type="button">${L('計埋點去呢個站', 'Plan how to get there')}</button><button class="btn-d big" id="farGo" type="button">${L('淨係倒數到站', 'Just count down')}</button></div>`, c => {
      c.querySelector('#farPlan').onclick = () => closeSheet(() => pg.close(() => planTo({label: stopName(stops[b]), ...stopLoc(stops[b])})));
      c.querySelector('#farGo').onclick = () => closeSheet(() => begin1(b, a, null));
    });
  };
  const begin1 = (b, a, here) => { const door = here ? doorMin(here) : 0;   // 落樓＋等𨋢，同附近頁、規劃頁一致
    startTrip({from: here ? {lat: here.lat, lng: here.lng, label: here.label} : null, walk0: here ? walkTo(b) + door : 0, door,
      legs: [{key, co, board: stops[b], bseq: b, alight: a != null ? stops[a] : null, aseq: a}], walkEnd: 0,
      to: a != null ? {label: stopName(stops[a]), ...stopLoc(stops[a])} : null}); };
  function paintNext(){
    const el = pg.querySelector('#nx');
    if (sel < 0) { el.innerHTML = `<p class="nx-s">${L('揀一個站，就見到幾時到。', 'Pick a stop to see arrivals.')}</p><button class="lk" type="button" data-nxlist>${L('揀車站', 'Choose a stop')}${icon.down}</button>`; return; }
    const id = stops[sel], d = S.here ? dist(S.here, stopLoc(id) || S.here) : null, last = sel === stops.length - 1, door = S.here ? doorMin(S.here) : 0;
    // 邊班趕得切：同首頁附近車站用返同一個計法
    const need = d == null || d >= 3000 || last ? 0 : reachMin(d), up = (etas?.list || []).filter(e => mins(e.t) >= 0), ok = up.find(e => mins(e.t) >= need);
    const adv = !need || !up.length || (ok && mins(ok.t) >= 60) ? '' : ok ? `<p class="nx-go"><b>${goText(mins(ok.t) - need)}</b>${L(`，趕 ${hhmm(ok.t)} 嗰班`, ` for the ${hhmm(ok.t)}`)}</p>` : `<p class="nx-go">${L(`去到要 ${need} 分鐘，暫時嘅班次趕唔切`, `${need} min away. Too far for these departures`)}</p>`;
    el.innerHTML = `<div class="nx-h"><div><h2>${esc(stopName(id))}</h2><p>${[sel === nearest && S.here ? L('最近你', 'Nearest to you') : '', d != null && d >= 3000 ? L(`離你 ${kmTo(d)}`, `${kmTo(d)} away`) : d != null ? (door ? L(`落樓 ${door} + 行 ${walkTo(sel)} 分鐘`, `${door} min lift + ${walkTo(sel)} min walk`) : L(`行 ${walkTo(sel)} 分鐘`, `${walkTo(sel)} min walk`)) : ''].filter(Boolean).join(' · ')}</p></div>${last ? '' : starBtn(favSpec(id, sel).fid, r.route + ' ' + stopName(id))}</div>
      <div class="st-etas">${last ? `<span class="none">${L('呢度係總站，揀返之前嘅站上車', 'Last stop. Pick an earlier one to board')}</span>` : etaHtml()}</div>${adv}
      ${last || board != null ? '' : `<button class="btn-y big" type="button" data-nxgo>${L('出門倒數', 'Countdown')}</button>`}`;
  }


  const list = pg.querySelector('#stops');
  const cum = i => board != null && i > board ? Math.round(rideMin(r, co, board, i)) : null;
  // 港鐵／輕鐵車費：由上車站（未揀就用撳開咗嘅站）計去每個站
  const railFare = i => { const b = board ?? (sel >= 0 ? sel : null); return b != null && i > b ? legFare(r, co, b, i) : null; };
  const badges = new Map(); if (rail) stops.forEach(id => badges.set(id, xferBadges(id, co, r.route)));
  const other = id => { const n = S.DB.stopList[id]?.name; return n ? (S.set.lang === 'en' ? n.zh : (n.en ? n.en.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : '')) : ''; };
  function etaHtml(){
    if (etas == null) return `<span class="none">${L('載入中…', 'Loading…')}</span>`;
    const l = etas.list.filter(e => mins(e.t) >= 0).slice(0, 3), one = l.length > 1 && l[0].plat && l.every(e => e.plat === l[0].plat);      // 全部同一個月台：寫一次就夠
    return l.map(e => `<span class="${e.sched ? 'sched' : ''}"><b>${mins(e.t) <= 0 ? L('即將', 'now') : mins(e.t) >= 60 ? hhmm(e.t) : mins(e.t) + L(' 分', ' min')}</b><small>${hhmm(e.t)}${e.plat && !one ? ' · ' + L(`${esc(e.plat)}號月台`, `Plat ${esc(e.plat)}`) : ''}${e.sched ? `<em>${L('時間表', 'sched.')}</em>` : ''}</small></span>`).join('') + (one ? `<p class="plat">${L(`${esc(l[0].plat)} 號月台`, `Platform ${esc(l[0].plat)}`)}</p>` : '')
      || `<span class="none">${esc(etas.note || (etas.err ? L('暫時攞唔到資料', 'Unavailable') : L('暫無班次', 'No service')))}</span>`;
  }
  // 統一收藏 ID 同格式（同附近頁完全一致，避免同一條港鐵／輕鐵出現兩個重複收藏）
  const favSpec = (id, i) => {
    if (co === 'mtr') {
      const dir = (r.bound?.mtr || '').startsWith('U') ? 'UP' : 'DOWN', dest = stops[stops.length - 1];
      return {fid: `mtr:${r.route}:${id}:${dir}:${dest}`, desc: {kind: 'mtr', line: r.route, sta: id, dir, dest}};
    }
    if (co === 'lightRail') {
      const rn = r.route.replace('*', '');
      return {fid: `lrt:${id}:${rn}:${r.dest.zh}`, desc: {kind: 'lrt', stop: id, route: rn, dest: r.dest}};
    }
    return {fid: key + '@' + id, desc: {kind: 'bus', key, co, stop: id, seq: i}};
  };
  function paint(){
    if (holding(paint)) return;
    paintNext();
    const cut = early || nearest < 5 || (sel >= 0 && sel < nearest) || board != null && board < nearest ? 0 : nearest - 2;      // 你行到去之前嗰啲站：收埋先
    list.innerHTML = (cut ? `<li class="st-early"><button class="lk" type="button" data-early>${L(`前面仲有 ${cut} 個站`, `${cut} earlier stops`)}${icon.down}</button></li>` : '') + stops.map((id, i) => {
      if (i < cut) return '';
      const f = rail ? railFare(i) : adjustFare(fareAt(r, i), co, r.route), c = cum(i), isSel = i === sel;
      const bd = rail ? badges.get(id) : '';
      const stSi = isSel ? stopServiceInfo(r, co, i) : null;
      return `<li class="${isSel ? 'open' : ''}${i === board ? ' board' : ''}${i === alight ? ' alight' : ''}${bd ? ' xfer' : ''}${i === nearest && S.here ? ' near' : ''}" data-i="${i}">
        <button class="st-btn" type="button" aria-expanded="${isSel}"><span class="st-n">${rail ? '' : i + 1}</span><span class="st-name">${esc(stopName(id))}${rail && other(id) ? `<small class="st-en">${esc(other(id))}</small>` : ''}${bd ? `<span class="xbs">${bd}</span>` : ''}</span>
        <span class="st-m">${i === board ? `<em class="tag y">${L('上車', 'Board')}</em>` : i === alight ? `<em class="tag w">${L('落車', 'Alight')}</em>` : c != null ? `+${c}′` : i === nearest && S.here && rail ? `<em class="tag n">${L('最近', 'Near')}</em>` : ''}${f != null && (rail || i < stops.length - 1) ? `<small>${money(f)}</small>` : ''}</span></button>
        ${isSel ? `<div class="st-x"><div class="st-etas">${etaHtml()}</div>${stSi ? `<p class="st-hrs${stSi.nearLast ? ' warn' : ''}">${L('此站頭班', 'First here')} ${stSi.approx ? '≈' : ''}${stSi.first} · ${L('尾班', 'Last')} ${stSi.approx ? '≈' : ''}${stSi.overnight ? L('翌日 ', 'next day ') : ''}${stSi.last}${stSi.nearLast ? ' · ' + L('就快尾班車', 'near last dep.') : ''}${stSi.night ? ' · ' + L('今晚通宵行車', 'running all night tonight') : ''}</p>` : ''}
          <div class="st-acts">${i < stops.length - 1 && i !== board ? `<button class="${board != null && i > board ? 'btn-d' : 'btn-y'} sm" data-board type="button">${L('喺度上車', 'Board here')}</button>` : ''}${board != null && i > board ? `<button class="btn-y sm" data-alight type="button">${L('喺度落車', 'Alight here')}</button>` : ''}${i > 0 ? `<button class="btn-d sm" data-ride type="button">${L('到站叫我落車', 'Alert me here')}</button>` : ''}${rail ? `<button class="btn-d sm" data-sta type="button">${L('全站班次', 'All trains here')}</button>` : ''}</div></div>` : ''}
      </li>`;
    }).join('');
    const tb = pg.querySelector('#tripbar');
    if (board != null) {
      const walk = S.here ? walkMin(dist(S.here, stopLoc(stops[board]))) : 0, door = S.here ? doorMin(S.here) : 0;   // 落樓＋等𨋢，同附近頁、規劃頁一致
      const jam = alight != null && isRoad(co) ? jamMin(r, co, board, alight) : 0, ride = alight != null ? Math.round(rideMin(r, co, board, alight)) + jam : null, fare = legFare(r, co, board, alight);
      tb.hidden = false;
      tb.innerHTML = `<div class="tb-t"><b>${esc(stopName(stops[board]))}${alight != null ? ' → ' + esc(stopName(stops[alight])) : ''}</b><small>${[S.here ? (door ? L(`落樓 ${door} + 行 ${walk} 分鐘`, `${door} min lift + ${walk} min walk`) : L(`步行 ${walk} 分鐘`, `${walk} min walk`)) : '', ride != null ? L(`坐約 ${ride} 分鐘${jam ? `（塞車多 ${jam}）` : ''}`, `~${ride} min ride${jam ? ` (+${jam} traffic)` : ''}`) : L('未揀落車站', 'No alight stop yet'), fare != null ? money(fare) : ''].filter(Boolean).join(' · ')}</small></div>
        <button class="btn-y" id="tbGo" type="button"><span>${L('出門倒數', 'Countdown')}</span></button>`;
      tb.querySelector('#tbGo').onclick = () => begin(board, alight);
    } else tb.hidden = true;
    if (map && line) { drawMarks(); drawBuses(); }
  }
  async function loadEta(){
    if (isRoad(co)) loadTraffic();
    if (sel < 0) return;
    const memo = cycle(), at = sel;
    const jobs = r.co.filter(c => r.stops[c]?.[sel]).map(c => etaFor(memo, c, r, r.stops[c][sel], sel));
    // 合併聯營路線（例如 101R 九巴＋城巴）：同時配對另一間公司對應車站一齊攞到站時間
    if (extras.length) {
      const loc = stopLoc(stops[sel]), sName = norm(S.DB.stopList[stops[sel]]?.name?.zh);
      for (const ek of extras) {
        const er = S.DB.routeList[ek];
        for (const ec of er.co) {
          const est = er.stops[ec] || [];
          let j = est.findIndex(sid => norm(S.DB.stopList[sid]?.name?.zh) === sName);
          if (j < 0 && loc) { let bd = 120; est.forEach((sid, idx) => { const p = stopLoc(sid); if (p) { const d = dist(loc, p); if (d < bd) { bd = d; j = idx; } } }); }
          if (j >= 0) jobs.push(etaFor(memo, ec, er, est[j], j));
        }
      }
    }
    // 小巴其他班次（例如 43 早上班次）喺同一個站都會停：一齊顯示，唔會出現「暫無班次」但其實有車
    if (vars) {
      const sName = norm(S.DB.stopList[stops[sel]]?.name?.zh);
      for (const [vk, vr] of vars) {
        if (vk === key || extras.includes(vk)) continue;
        const vst = vr.stops.gmb || [], j = vst.findIndex(sid => sid === stops[sel] || norm(S.DB.stopList[sid]?.name?.zh) === sName);
        if (j >= 0) jobs.push(etaFor(memo, 'gmb', vr, vst[j], j));
      }
    }
    const res = await Promise.all(jobs);
    if (at !== sel) return;
    etas = {list: res.flatMap(x => x.list).sort((a, b) => a.t - b.t).filter((e, i, a) => !i || e.t - a[i - 1].t > 45000), note: res.map(x => x.note).find(Boolean), err: res.every(x => x.err)};
    if (etas.err && !etas.list.length) etas.list = ttEst([{key, co, seq: at}]);
    else if (!etas.list.length && (!etas.note || /60/.test(etas.note)) && !rail) { const t = nextDepAfter(r, co, at, now()); if (t && t - now() < 16 * 3600e3) etas.note = L(`下一班 ${hhmm(t)}（時間表）`, `Next ${hhmm(t)} (timetable)`); }
    paint();
  }
  list.onclick = e => {
    const li = e.target.closest('li'); if (!li) return;
    if (e.target.closest('[data-early]')) { early = true; paint(); return; }
    const i = +li.dataset.i;
    if (e.target.closest('[data-sta]')) { stationSheet(stops[i], co); return; }
    if (e.target.closest('[data-ride]')) { rideSheet(key, co, stops, i); return; }
    if (e.target.closest('[data-board]')) { board = i; if (alight != null && alight <= i) alight = null; paint(); return; }
    if (e.target.closest('[data-alight]')) { alight = i; paint(); toast(L('已揀落車站', 'Alight stop set')); return; }
    if (e.target.closest('.st-btn')) { sel = sel === i ? -1 : i; etas = null; paint(); loadEta(); if (map) map.panTo([stopLoc(stops[i]).lat, stopLoc(stops[i]).lng]); }
  };
  // 真實行車路徑（hkbus 整理嘅政府資料）；攞唔到就用車站之間直線
  let path = null, stopAt = null, buses = [];
  async function loadPath(){
    const x = await roadPath(r, co); if (x) { path = x.pts; stopAt = x.at; }
  }
  // 巴士大約去到邊：由揀咗嗰個站嘅到站時間，按行車時間推返轉頭
  function drawBuses(){
    buses.forEach(m => m.remove()); buses = [];
    const note = pg.querySelector('#mapEst'); note.hidden = true;
    if (!map || rail || sel < 1 || !etas) return;
    const c = cumTimes(r, co);
    for (const e of etas.list) {
      if (e.sched || buses.length >= 4) continue;
      const want = c[sel] - (e.t - now()) / 60000 / roadF(co);
      if (want < 0 || want > c[sel] + 1) continue;                  // 未開出
      let k = 0; while (k < sel - 1 && c[k + 1] < want) k++;
      const f = Math.min(1, Math.max(0, (want - c[k]) / (c[k + 1] - c[k] || 1)));
      const a = stopLoc(stops[k]), b = stopLoc(stops[k + 1]); if (!a || !b) continue;
      const p = path ? path[Math.round(stopAt[k] + (stopAt[k + 1] - stopAt[k]) * f)] : {lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f};
      buses.push(window.L.marker([p.lat, p.lng], {icon: window.L.divIcon({className: 'pin bus', html: esc(routeLabel(r)), iconSize: [16 + String(r.route).length * 9, 26]}), interactive: false, zIndexOffset: 900}).addTo(map));
    }
    note.hidden = !buses.length;
  }
  let marks = [];
  function drawMarks(){
    marks.forEach(m => m.remove()); marks = [];
    stops.forEach((id, i) => {
      const p = stopLoc(id); if (!p) return;
      const cls = i === board ? 'board' : i === alight ? 'alight' : i === sel ? 'sel' : 'dot';
      marks.push(window.L.marker([p.lat, p.lng], {icon: pin(cls === 'dot' ? '' : String(i + 1), cls, cls === 'dot' ? 6 : 26), zIndexOffset: cls === 'dot' ? 0 : 500})
        .on('click', () => { sel = i; etas = null; paint(); loadEta(); pg.querySelector(`li[data-i="${i}"]`)?.scrollIntoView({block: 'center', behavior: 'smooth'}); }).addTo(map));
    });
  }
  async function initMap(){
    if (map) { map.invalidateSize(); return; }
    try {
      const pts = stops.map(stopLoc).filter(Boolean);
      const box = pg.querySelector('#rmap');
      const ready = loadPath();
      map = await makeMap(box, pts[Math.max(0, sel)] || pts[0], 15, {preview: true});
      // 預覽：上下掃碌頁面；撳地圖（唔係撳站）就開全螢幕，一隻手指拖動
      const hint = document.createElement('button'); hint.type = 'button'; hint.className = 'map-hint'; hint.textContent = L('放大地圖', 'Expand map'); box.appendChild(hint);
      const setFull = on => {
        box.classList.toggle('full', on); document.body.classList.toggle('mapfull', on);
        for (const h of ['dragging', 'touchZoom', 'doubleClickZoom', 'scrollWheelZoom']) on ? map[h].enable() : map[h].disable();
        hint.textContent = on ? L('收細地圖', 'Close map') : L('放大地圖', 'Expand map');
        setTimeout(() => { map.invalidateSize(); if (line) map.fitBounds(line.getBounds(), {padding: on ? [36, 90] : [20, 20]}); }, 60);
      };
      let full = false;
      const open = () => { if (full) return; full = true; setFull(true); addLayer(() => { full = false; setFull(false); }); };
      if (matchMedia('(min-width:1000px)').matches) { hint.hidden = true; full = true; for (const h of ['dragging', 'touchZoom', 'doubleClickZoom', 'scrollWheelZoom']) map[h].enable(); }   // 電腦版：右邊大地圖直接拖得
      hint.onclick = e => { e.stopPropagation(); if (full) back(); else open(); };
      map.on('click', () => { if (!full) open(); });
      const ll = pts.map(p => [p.lat, p.lng]);
      const casing = window.L.polyline(ll, {color: '#1b1b1a', weight: 9, interactive: false}).addTo(map);
      line = window.L.polyline(ll, {color: col || '#ffc917', weight: 5, interactive: false}).addTo(map);
      ready.then(() => { if (!path || !pg.isConnected) return; const q = path.map(p => [p.lat, p.lng]); casing.setLatLngs(q); line.setLatLngs(q); map.fire('names'); drawBuses(); });
      if (S.here) window.L.marker([S.here.lat, S.here.lng], {icon: youIcon(), interactive: false}).addTo(map);
      map.fitBounds(line.getBounds(), {padding: [20, 20]});           // 先睇晒成條路線；撳站先移過去
      drawMarks(); drawBuses();
    } catch { pg.querySelector('#rmap').innerHTML = `<p class="loading">${L('地圖載入唔到', 'Map unavailable')}</p>`; }
  }
  initMap();
  paint(); loadEta();
  timer = setInterval(() => { if (!document.hidden) loadEta(); }, rail ? 20000 : 30000);
}
