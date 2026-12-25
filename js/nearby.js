// 港住走 · 附近車站
import {S, $, esc, destHtml, store, L, nm, dist, stopsWithin, walkMin, doorMin, reachMin, goText, mins, hhmm, flaps, routeTiles, lineTiles, lrtTiles, tilesFor, routeLabel, lineName, lineColor, coTag, coName,
  stopLoc, stopName, bearing, compass, icon, FERRY, toast, now, nextDepAfter, stopServiceInfo, isSpecialSvc} from './core.js';
import {cycle, etaFor, mtrBoard, lrtBoard, ttEst} from './eta.js';
import {on, holding, setHere, startGps, stopGps, gpsOn, attachPicker, toggleFav, isFav, openSheet, closeSheet} from './ui.js';
import {makeMap, pin, youIcon} from './map.js';
import {openRoute} from './route.js';
import {startTrip} from './trip.js';
import {exitNear, exitTxt} from './exits.js';

const RADII = ['auto', 30, 100, 300, 500];
const WIDE = matchMedia('(min-width:1000px)');      // 電腦版：地圖長開喺右邊
let maxGroups = 14, showAll = false, lastMode = '';                // 首頁只列最近 3 個站，撳「睇全部」先攤開
const FEW = 3, FEW_ROWS = 3;
const ASK = () => L('撳「定位」，就見到附近幾時有車到', 'Tap Locate to see what’s coming near you');
const MAP_IC = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6l6-2.500 6 2.500 6-2.500V18l-6 2.500L9 18l-6 2.500zM9 3.500V18M15 6v14.500" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>', LIST_IC = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const PRESETS = [['HUH', '紅磡', 'Hung Hom'], ['MOK', '旺角', 'Mong Kok'], ['CEN', '中環', 'Central'], ['CAB', '銅鑼灣', 'Causeway Bay'], ['SHT', '沙田', 'Sha Tin'], ['TUM', '屯門', 'Tuen Mun'], ['TUC', '東涌', 'Tung Chung']];
const NEAR_MODES = [['all', '全部', 'All'], ['mtr', '港鐵', 'MTR'], ['bus', '巴士', 'Bus'], ['gmb', '小巴', 'Minibus'], ['lrt', '輕鐵', 'Light Rail'], ['tram', '電車', 'Tram'], ['ferry', '渡輪', 'Ferry']];
let hiddenN = 0, lastView = '', groups = [], effR = 30, note = '', lastFetch = 0, cyc = 0, mode = store.get('nearMode', 'list'), map = null, rowsById = new Map(), panned = false, viewAt = null, viewR = null, filtMode = 'all', filtQ = '';

export function initNearby(){
  const v = $('v-near');
  v.innerHTML = `
  <div class="near-grid"><div class="wrap near-main"><div id="today"><div id="home"></div><section id="hFav" hidden></section><div id="hMore"></div></div>
  <section class="where">
    <div class="loc">
      <div class="loc-txt"><h2 class="loc-name" id="locName">${L('附近有咩車？', 'What’s nearby?')}</h2><p class="loc-sub" id="locSub">${ASK()}</p></div>
      <button class="round" id="nqBtn" type="button" aria-expanded="false" aria-label="${L('搜尋車站或地方', 'Search a stop or place')}">${icon.search}</button>
      <button class="round" id="modeBtn" type="button"></button>
      <button class="btn-y" id="gpsBtn" type="button" aria-label="${L('定位', 'Locate')}">${icon.gps}<span>${L('定位', 'Locate')}</span></button>
    </div>
    <div class="srow"><div class="search">${icon.search}<input id="nq" type="search" placeholder="${L('搜尋車站或地方', 'Stop or place')}" autocomplete="off" enterkeyhint="search" aria-label="${L('搜尋車站或地方，例如：理工大學', 'Stop or place')}"><div class="results" id="nres" role="listbox"></div></div></div>
    <div class="chips" id="chips"></div>
  </section>
  <div id="nstatus"></div><div id="nfilt" class="nfilt" hidden><div class="chips" id="nfChips"></div><div class="nf-q" id="nfBox" hidden><input id="nfq" type="search" autocomplete="off" placeholder="${L('篩路線、目的地', 'Filter route or place')}" aria-label="${L('篩選附近路線', 'Filter nearby routes')}"></div></div><div id="board" class="board"></div></div>
  <div class="near-side"><div class="wrap"><div id="nmap" class="bigmap" hidden></div></div></div></div>`;

  $('gpsBtn').onclick = () => startGps(true);
  $('locSub').onclick = e => { if (e.target.closest('.loc-back')) startGps(true); };
  // 已經定位：搜尋格同常用地區收埋，撳放大鏡先出返嚟
  const pick = on => { v.querySelector('.where').classList.toggle('seek', on); $('nqBtn').setAttribute('aria-expanded', String(on)); $('nqBtn').innerHTML = on ? icon.x : icon.search; };
  $('nq').addEventListener('focus', () => pick(true));
  $('nqBtn').onclick = () => { const on = !v.querySelector('.where').classList.contains('seek'); pick(on); if (on) $('nq').focus(); };
  WIDE.addEventListener?.('change', () => render());
  attachPicker($('nq'), $('nres'), p => { stopGps(); setHere({...p, mode: 'manual'}); }, {places: true, saved: true});
  $('chips').innerHTML = PRESETS.filter(([c]) => S.DB.stopList[c]).map(([c, zh, en]) => `<button class="chip" type="button" data-c="${c}">${L(zh, en)}</button>`).join('');
  $('chips').onclick = e => { const b = e.target.closest('[data-c]'); if (!b) return; const s = stopLoc(b.dataset.c); stopGps(); setHere({lat: s.lat, lng: s.lng, label: b.textContent + L('站', ' Stn'), mode: 'manual', kind: 'stop', noDoor: true}); };
  // 範圍揀選放咗入狀態列（省位）；用事件委派，因為狀態列會重畫
  $('nstatus').addEventListener('change', e => { if (e.target.id !== 'rad') return; S.set.radius = e.target.value === 'auto' ? 'auto' : +e.target.value; store.set('settings', S.set); makeGroups(); });
  $('nstatus').addEventListener('click', e => {
    const b = e.target.closest('[data-fix]'); if (!b) return;
    if (b.dataset.fix === 'map') { mode = 'map'; store.set('nearMode', mode); paintCtrl(); render(); toast(L('喺地圖撳一下你所在嘅位置', 'Tap where you are on the map')); }
    else $('nqBtn').click();
  });
  $('modeBtn').onclick = () => { mode = mode === 'map' ? 'list' : 'map'; store.set('nearMode', mode); paintCtrl(); render(); };
  $('nfChips').onclick = e => { const b = e.target.closest('[data-nf]'); if (!b) return; filtMode = b.dataset.nf; render(); refresh(groups.some(g => !g.loaded)); };
  $('nfq').oninput = e => { const first = !filtQ; filtQ = e.target.value.trim().toLowerCase(); render(); if (first && filtQ) refresh(groups.some(g => !g.loaded)); };
  $('board').addEventListener('click', e => {
    if (e.target.closest('#allStops')) { showAll = true; render(); refresh(groups.some(g => !g.loaded)); return; }
    if (e.target.closest('#fewStops')) { showAll = false; render(); v.querySelector('.where').scrollIntoView({block: 'start'}); return; }
    if (e.target.closest('#moreStops')) { maxGroups += 14; makeGroups(); return; }
    if (e.target.closest('#clrNearFilt')) { filtMode = 'all'; filtQ = ''; $('nfq').value = ''; render(); return; }
    onBoardClick(e);
  });
  $('board').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-row]')) { e.preventDefault(); onBoardClick(e); } });
  paintCtrl();

  on('exits', render);
  on('here', p => { if (p.mode !== 'gps' || (lastMode !== 'gps' && document.activeElement !== $('nq'))) pick(false); lastMode = p.mode; maxGroups = 14; paintLoc(); makeGroups(); });
  on('places', () => render());
  on('acc', paintLoc);
  on('gps', st => {
    const btn = $('gpsBtn'), liveTracking = st === 'on' || (st === 'rough' && S.here?.mode === 'gps');
    btn.toggleAttribute('aria-busy', st === 'busy' || (st === 'rough' && S.here?.mode !== 'gps'));
    btn.classList.toggle('tracking', liveTracking);
    btn.querySelector('span').textContent = liveTracking ? L('追蹤中', 'Live') : L('定位', 'Locate');
    if (st === 'outside') { $('locName').textContent = L('你而家唔喺香港', 'You are outside Hong Kong'); $('locSub').textContent = L('可以搜尋或者揀一個地點試用', 'Search or pick a place to try'); }
    // 停咗定位（包括一開 app 自動定位俾人撳「不允許」）：唔好一直顯示「定位緊…」
    if (st === 'off' || st === 'denied') {
      if (S.here) paintLoc();
      else $('locSub').textContent = store.get('gpsDenied', false)
        ? L('冇定位權限 · 可以搜尋或者揀一個地點（要用定位就喺手機設定開返瀏覽器位置權限）', 'No location permission · search or pick a place')
        : ASK();
    }
    if (st === 'denied') toast(L('你冇俾定位權限，可以用搜尋或者揀地點。', 'Location permission denied. Search or pick a place.'));
    if (st === 'error') toast(L('暫時攞唔到位置', 'Could not get location'));
    if ((st === 'rough' || st === 'busy') && S.here?.mode !== 'gps') { $('locSub').textContent = st === 'rough' ? L('定位緊，等 GPS 收到衛星（行近窗口會快啲）…', 'Locating. Waiting for GPS (near a window helps)…') : L('定位緊…', 'Locating…'); }
  });
  on('favs', () => render());
  on('tab', t => { if (t === 'near') { refresh(); if (mode === 'map' || WIDE.matches) render(); } else document.body.classList.remove('mapmode'); });
  setInterval(() => { if (!$('v-near').hidden) refresh(); }, 5000);
  setInterval(() => { if (!$('v-near').hidden && groups.length && !document.hidden) render(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  paintLoc(); render();
}

function paintCtrl(){
  const m = mode === 'map', b = $('modeBtn'); b.innerHTML = m ? LIST_IC : MAP_IC; b.setAttribute('aria-label', m ? L('顯示列表', 'Show list') : L('顯示地圖', 'Show map'));
}
function paintLoc(){
  const h = S.here;
  $('v-near').classList.toggle('located', !!h);
  if (!h) { for (const b of $('chips').children) b.setAttribute('aria-pressed', 'false'); return; }
  $('locName').textContent = h.mode === 'gps' ? L('附近車站', 'Nearby stops') : L(`${h.label}附近`, `Near ${h.label}`);
  const upd = [!lastFetch ? '' : S.online ? L(`${hhmm(lastFetch)} 更新`, `Updated ${hhmm(lastFetch)}`) : L(`離線 · ${S.lastOk ? hhmm(S.lastOk) : '之前'} 嘅資料`, `Offline · data from ${S.lastOk ? hhmm(S.lastOk) : 'earlier'}`)].filter(Boolean).join(' · ') || (groups.length ? L('載入緊班次…', 'Loading arrivals…') : '');
  const sub = $('locSub'), back = h.mode !== 'gps';
  if (!back) sub.textContent = upd;
  else if (sub.dataset.u !== upd || !sub.querySelector('.loc-back')) sub.innerHTML = `<button class="loc-back" type="button">${icon.gps}${L('返去我嘅位置', 'Back to my location')}</button><br>${esc(upd)}`;
  sub.dataset.u = upd;
  for (const b of $('chips').children) b.setAttribute('aria-pressed', String(h.mode === 'manual' && h.label === b.textContent + L('站', ' Stn')));
}

/* ---------- 分組 ---------- */
// 車站行車方向：用之後兩三個站嘅位置計（轉彎位都比較準）
const headCache = new Map();
function stopHeading(id){
  if (headCache.has(id)) return headCache.get(id);
  const a = stopLoc(id); let h = null;
  for (const e of S.IDX.get(id) || []) {
    if (e.co === 'mtr' || e.co === 'lightRail') continue;
    const st = S.DB.routeList[e.key].stops[e.co];
    for (let k = e.seq + 1; k < Math.min(st.length, e.seq + 4); k++) { const b = stopLoc(st[k]); if (a && b && dist(a, b) > 120) { h = bearing(a, b); break; } }
    if (h == null && e.seq + 1 < st.length) { const b = stopLoc(st[e.seq + 1]); if (a && b && dist(a, b) > 20) h = bearing(a, b); }
    if (h != null) break;
  }
  headCache.set(id, h); return h;
}
const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
function makeGroups(){
  if (!S.here) return;
  const want = S.set.radius;
  let near = [], ladder = want === 'auto' ? [30, 100, 300, 500] : RADII.filter(r => r !== 'auto' && r >= want);
  note = ''; hiddenN = 0;
  for (const r of ladder) {
    near = stopsWithin(S.here, r); effR = r;
    const named = new Set(near.map(s => S.DB.stopList[s.id].name.zh));
    if (want === 'auto' ? named.size >= 3 || (r >= 300 && near.length) : near.length) break;
  }
  
  if (want !== 'auto' && effR > want && near.length) note = L(`${want} 米內冇車站，已擴大到 ${effR} 米`, `No stops within ${want} m, widened to ${effR} m`);
  const gs = [];
  for (const s of near) {
    const st = S.DB.stopList[s.id], ents = S.IDX.get(s.id) || [];
    const rail = ents.some(e => e.co === 'mtr' || e.co === 'lightRail');
    const h = rail ? null : stopHeading(s.id);
    // 同名車站：30 米內，或者 100 米內而且同一個行車方向，先當係同一個站（對面馬路會分開）
    let g = gs.find(x => x.name.zh === st.name.zh && (dist(x.loc, st.location) < 30 && (h == null || x.h0 == null || angDiff(h, x.h0) < 100) || dist(x.loc, st.location) < 100 && h != null && x.h0 != null && angDiff(h, x.h0) < 45));
    if (!g) { if (gs.length >= maxGroups && !rail) { hiddenN++; continue; } g = {name: st.name, loc: st.location, d: s.d, stops: [], rows: new Map(), dyn: [], loaded: false, rail: false, h0: h}; gs.push(g); }
    g.stops.push(s.id); if (rail) g.rail = true;
  }
  for (const g of gs) {
    g.walk = walkMin(g.d); g.cos = new Set(); g.heading = g.h0;
    for (const id of g.stops) for (const e of S.IDX.get(id) || []) {
      const r = S.DB.routeList[e.key], st = r.stops[e.co];
      g.cos.add(e.co);
      if (e.co === 'mtr' || e.co === 'lightRail') continue;
      if (e.seq === st.length - 1) continue;
      // 同一條路線、同一個目的地合併成一行：資料入面城巴每個班次變化（+1、+2…）同大細楷唔同都係獨立 key，
      // 但到站時間一樣，唔合併就會見到兩行一模一樣；特別班嘅班次會一齊顯示
      const rk = (e.co === 'tram' ? 'tram' : r.route) + '|' + (r.dest?.zh || '').replace(/\s+/g, '');
      let row = g.rows.get(rk);
      if (!row) { row = {kind: 'bus', key: e.key, co: e.co, cos: new Set(), route: r.route, dest: r.dest, etas: [], note: '', srcs: []}; g.rows.set(rk, row); }
      row.cos.add(e.co);
      // 要連 key 一齊比較：小巴 43 正常班次同早上班次喺同一個站（同一個 stop id），漏咗就睇唔到早上班次嘅到站時間
      row.d = Math.min(row.d ?? Infinity, dist(S.here, stopLoc(id)));      // 同名但唔同位置嘅站牌：跟返呢條路線嗰支計
      if (!row.srcs.some(x => x.co === e.co && x.stop === id && x.key === e.key)) row.srcs.push({co: e.co, stop: id, seq: e.seq, key: e.key});
      // 撳入路線詳情時打開正常班次，唔好打開咗特別班
      if (isSpecialSvc(S.DB.routeList[row.key]) && !isSpecialSvc(r)) row.key = e.key;
    }
  }
  groups = gs; lastFetch = 0;
  render(); refresh(true);
}

async function loadGroup(g, memo){
  const jobs = [];
  for (const row of g.rows.values()) jobs.push(Promise.all(row.srcs.map(s => etaFor(memo, s.co, S.DB.routeList[s.key || row.key], s.stop, s.seq))).then(res => {
    const ok = res.filter(x => !x.err);
    if (!ok.length && row.etas.some(e => !e.tt && mins(e.t) >= 0)) { row.stale = true; return; }      // 離線：保留上次資料
    row.stale = false; row.err = !ok.length;
    if (row.err) { row.etas = ttEst(row.srcs.map(s => ({...s, key: s.key || row.key}))); row.note = ''; return; }
    row.etas = ok.flatMap(x => x.list).sort((a, b) => a.t - b.t).filter((e, i, a) => !i || e.t - a[i - 1].t > 45000);
    row.note = ok.map(x => x.note).find(Boolean) || '';
    // 冇實時班次（例如半夜）：按時間表講下一班幾點，清楚標明係時間表
    if (!row.etas.length && ok.length) {
      // 同一行可能合併咗幾款班次（例如小巴 43 早上班次 06:00 開、正常班次 09:00 先開）：要攞最早嗰班
      const t = row.srcs.map(s => nextDepAfter(S.DB.routeList[s.key || row.key], s.co, s.seq, now())).filter(x => x != null).sort((a, b) => a - b)[0];
      if (t && t - now() < 90 * 60000) row.etas = [{t, sched: true, tt: true}];
      else if (t && t - now() < 16 * 3600e3) row.note = L(`下一班 ${hhmm(t)}（時間表）`, `Next ${hhmm(t)} (timetable)`);
    }
  }));
  const dyn = [];
  for (const id of g.stops) {
    const ents = S.IDX.get(id) || [];
    const lines = [...new Set(ents.filter(e => e.co === 'mtr').map(e => S.DB.routeList[e.key].route))];
    if (lines.length) jobs.push(mtrBoard(memo, id, lines).then(r => dyn.push(...r)));
    if (ents.some(e => e.co === 'lightRail')) jobs.push(lrtBoard(memo, id).then(r => dyn.push(...r)));
  }
  await Promise.allSettled(jobs);
  if (!(dyn.every(x => x.err) && g.dyn.length)) g.dyn = dyn;
  g.loaded = true;
}
// 大屏班次牌：最近 4 個車站嘅全部班次
export async function wallRows(onPart){
  if (!groups.length) return null;
  const memo = cycle(), gs = groups.slice(0, 4); await Promise.all(gs.map(g => loadGroup(g, memo).then(() => onPart?.(wallList(gs)))));
  return wallList(gs);
}
function wallList(gs){
  const seen = new Set(), out = [];
  for (const g of gs) for (const r of [...g.rows.values(), ...g.dyn]) { const id = r.kind + (r.line || r.route) + (r.kind === 'mtr' ? r.dest : nm(r.dest)); if (!r.etas.length || seen.has(id)) continue; seen.add(id); out.push({id, kind: r.kind, line: r.line, route: r.route, key: r.key, dest: r.dest, etas: r.etas, at: nm(g.name)}); }
  return out;
}
const filtering = () => filtMode !== 'all' || !!filtQ;
// 最近嘅站可能全部冇車（例如深夜、特別班車站）：數夠 3 個有車嘅站先停，最多睇 8 個
const idleG = g => g.loaded && ![...g.rows.values(), ...g.dyn].some(r => live(r).length || r.err);
const fewN = () => { let n = 0, i = 0; for (; i < groups.length && n < FEW && i < 8; i++) if (!idleG(groups[i])) n++; return i; };
const shownGroups = () => showAll || filtering() ? groups : groups.slice(0, fewN());
async function refresh(force){
  if (!groups.length || document.hidden || $('v-near').hidden) return;
  if (!force && Date.now() - lastFetch < 29000) return;
  lastFetch = Date.now();
  const my = ++cyc, memo = cycle();
  // 只查畫面見到嗰幾個站，慳流量又快
  for (const did = new Set(); ;) {
    const todo = shownGroups().filter(g => !did.has(g)); if (!todo.length || my !== cyc) break;
    await Promise.all(todo.map(g => { did.add(g); return loadGroup(g, memo).then(() => { if (my === cyc) render(); }); }));
  }
}

/* ---------- 顯示 ---------- */
const live = r => r.etas.filter(e => mins(e.t) >= 0);
const needMin = (g, row) => reachMin(row?.d ?? g.d);
// 大字係趕得切嗰班；趕唔切嘅縮細、劃線
function etaCell(row, key, need = 0){
  const list = live(row);
  if (!list.length) return `<span class="none">${esc(row.err ? L('暫時攞唔到資料', 'Unavailable') : row.note || L('暫無班次', 'No service'))}</span>`;
  const okI = list.findIndex(e => mins(e.t) >= need), i0 = Math.max(0, okI), e0 = list[i0];
  const m = mins(e0.t), cls = (e0.sched ? ' sched' : '') + (okI < 0 ? ' gone' : '');
  const miss = okI > 0 ? `<s class="miss" aria-label="${L('趕唔切嘅班次', 'Too soon to catch')}">${mins(list[i0 - 1].t) <= 0 ? L('即將', 'Now') : mins(list[i0 - 1].t)}</s>` : '';
  const big = m <= 0 ? `<div class="big now${cls}">${miss}${flaps(L('即將', 'Now'), key)}</div>`
    : m >= 60 ? `<div class="big far${cls}">${miss}${flaps(hhmm(e0.t), key)}</div>`
    : `<div class="big${cls}">${miss}${flaps(String(m), key)}<span class="u">${L('分', 'min')}</span></div>`;
  const nx = list.slice(i0 + 1, i0 + 3);
  let small = '';
  if (e0.tt) small = L('按時間表估計', 'Timetable estimate');
  else if (e0.sched) small = L('時間表班次', 'Scheduled');
  else if (m >= 60) small = L('下一班', 'Next');
  else if (nx.length) small = L('之後 ', 'then ') + nx.map(e => mins(e.t) >= 60 ? hhmm(e.t) : mins(e.t) <= 0 ? L('即將', 'now') : mins(e.t)).join(' · ') + (mins(nx[nx.length - 1].t) < 60 ? L(' 分', ' min') : '');
  return big + (small ? `<small>${esc(small)}</small>` : '');
}
function advice(row, need){
  const list = live(row);
  if (!list.length || mins(list[0].t) >= 60) return '';
  const ok = list.find(e => mins(e.t) >= need);
  if (!ok) return `<span class="adv est">${L(`去到要 ${need} 分鐘，趕唔切`, `${need} min away, can’t make it`)}</span>`;
  // 喺街唔使講幾時出門：一行淨係得一個時間，即係架車幾時到
  return doorMin(S.here) ? `<span class="adv go">${goText(mins(ok.t) - need)}</span>` : '';
}
function rowHtml(g, row){
  let rt, sub, fid, label;
  if (row.kind === 'mtr') {
    rt = lineTiles(row.line);
    sub = row.plat ? L(`${esc(row.plat)} 號月台`, `Platform ${esc(row.plat)}`) : esc(lineName(row.line));
    fid = row.key; label = lineName(row.line);
  } else if (row.kind === 'lrt') {
    rt = row.route ? lrtTiles(row.route) : routeTiles(L('輕鐵', 'LR'), 'r' + g.name.zh + row.key);
    sub = coTag('lightRail') + (row.plat ? ' · ' + L(`${esc(row.plat)} 號月台`, `Platform ${esc(row.plat)}`) : '');
    fid = row.key; label = row.route;
  } else {
    rt = tilesFor(S.DB.routeList[row.key], 'r' + g.name.zh + row.key);
    sub = [...row.cos].map(coTag).join(' + ');
    fid = row.key + '@' + row.srcs[0].stop; label = routeLabel(S.DB.routeList[row.key]);
  }
  rowsById.set(fid, {g, row});
  const dest = row.kind === 'mtr' ? (row.dest ? stopName(row.dest) : lineName(row.line)) : nm(row.dest) || L('輕鐵', 'Light Rail');
  const need = needMin(g, row), l0 = live(row).find(e => mins(e.t) >= need) || live(row)[0], m0 = l0 ? mins(l0.t) : null;
  const etaTxt = l0 ? (m0 <= 0 ? L('即將到站', 'arriving now') : m0 >= 60 ? L(`${hhmm(l0.t)} 到`, `due ${hhmm(l0.t)}`) : L(`${m0} 分鐘後到`, `in ${m0} minutes`)) : (row.note || L('暫無班次', 'no service'));
  return `<div class="row${isFav(fid) ? ' fav' : ''}${row.stale ? ' stale' : ''}" data-row="${esc(fid)}" tabindex="0" role="button" aria-label="${esc(label + ' ' + L('往', 'to') + ' ' + dest + '，' + etaTxt)}">
    ${rt}<div class="dst"><b>${destHtml(dest)}${isFav(fid) ? `<span class="pinned" role="img" aria-label="${L('常用', 'Pinned')}">${icon.star(true)}</span>` : ''}</b><small>${sub}</small></div>
    <div class="eta">${etaCell(row, 'e' + fid, need)}</div>${advice(row, need)}</div>`;
}
function rowMode(r){
  if (r.kind === 'mtr') return 'mtr';
  if (r.kind === 'lrt') return 'lrt';
  if (r.cos?.has('gmb') || r.co === 'gmb') return 'gmb';
  if (FERRY.has(r.co)) return 'ferry';
  if (r.co === 'tram') return 'tram';
  return 'bus';
}
function matchNear(r){
  if (filtMode !== 'all' && rowMode(r) !== filtMode) return false;
  if (!filtQ) return true;
  const rtTxt = r.kind === 'mtr' ? `${r.line} ${lineName(r.line)}` : String(r.route || '');
  const destTxt = r.kind === 'mtr' ? (r.dest ? stopName(r.dest) : '') : `${r.dest?.zh || ''} ${r.dest?.en || ''}`;
  return `${rtTxt} ${destTxt}`.toLowerCase().includes(filtQ);
}
function paintNearFilter(){
  const box = $('nfilt'); if (!box) return;
  const show = !!S.here && (mode === 'list' || WIDE.matches) && groups.length > 0;
  box.hidden = !show;
  if (!show) return;
  const avail = new Set(['all']);
  for (const g of groups) {
    for (const c of g.cos) {
      if (c === 'mtr') avail.add('mtr');
      else if (c === 'lightRail') avail.add('lrt');
      else if (c === 'gmb') avail.add('gmb');
      else if (FERRY.has(c)) avail.add('ferry');
      else if (c === 'tram') avail.add('tram');
      else avail.add('bus');
    }
  }
  if (!avail.has(filtMode)) filtMode = 'all';
  $('nfBox').hidden = !showAll && !filtQ;                  // 睇晒全部車站先需要打字篩
  if (avail.size < 3 && !showAll) { box.hidden = true; filtMode = 'all'; return; }      // 得一種車就唔使篩
  $('nfChips').innerHTML = NEAR_MODES.filter(([k]) => avail.has(k)).map(([k, zh, en]) => `<button class="chip sm" type="button" data-nf="${k}" aria-pressed="${filtMode === k}">${L(zh, en)}</button>`).join('');
}
function groupHtml(g, i){
  const rawAll = [...g.rows.values(), ...g.dyn];
  const filt = filtering();
  const all = filt ? rawAll.filter(matchNear) : rawAll;
  if (filt && g.loaded && !all.length) return '';
  if (filt && !g.loaded && filtMode !== 'all') {
    const hasMode = [...g.cos].some(c => (filtMode === 'mtr' && c === 'mtr') || (filtMode === 'lrt' && c === 'lightRail') || (filtMode === 'gmb' && c === 'gmb') || (filtMode === 'ferry' && FERRY.has(c)) || (filtMode === 'tram' && c === 'tram') || (filtMode === 'bus' && !['mtr', 'lightRail', 'gmb', 'tram'].includes(c) && !FERRY.has(c)));
    if (!hasMode) return '';
  }
  const has = r => live(r).length > 0;
  const fid = r => r.kind === 'bus' ? r.key + '@' + r.srcs[0].stop : r.key;
  const next = r => live(r)[0]?.t ?? Infinity;
  // 固定次序（唔再按到站時間排）：每次更新唔會跳位，撳緊都唔會撳錯
  const kindOrd = r => r.kind === 'mtr' ? 0 : r.kind === 'lrt' ? 1 : 2;
  const destOf = r => r.kind === 'mtr' ? (r.dest || '') : nm(r.dest) || '';
  all.sort((a, b) => (isFav(fid(b)) - isFav(fid(a))) || (kindOrd(a) - kindOrd(b)) || String(a.route || a.line || '').localeCompare(String(b.route || b.line || ''), 'en', {numeric: true}) || destOf(a).localeCompare(destOf(b), 'zh-HK'));
  const lv = all.filter(r => has(r) || isFav(fid(r))), idle = all.filter(r => !has(r) && !isFav(fid(r)));
  const dm = Math.round(g.d), sta = g.cos.has('mtr') && g.stops.find(id => (S.IDX.get(id) || []).some(e => e.co === 'mtr')), ent = sta && S.here ? exitNear(sta, S.here, S.here.mode === 'gps') : null;
  const head = `<div class="stop-h"><span class="num">${i + 1}</span><div class="stop-t"><h2>${esc(nm(g.name))}</h2><p>${[...g.cos].map(coTag).join(' ')}${g.heading != null ? ` <span class="dir">${icon.arrow(g.heading)}${L(`往${compass(g.heading)}行`, `heading ${compass(g.heading)}`)}</span>` : ''}</p>${ent && ent.d < 600 ? `<p class="ent">${L(`最近入口 ${esc(exitTxt(ent))} · ${Math.max(5, Math.round(ent.d / 5) * 5)} 米`, `Nearest: ${esc(exitTxt(ent))} · ${Math.max(5, Math.round(ent.d / 5) * 5)} m`)}</p>` : ''}</div>
    <div class="dist"><strong>${dm}<span>${L(' 米', ' m')}</span></strong><span>${L(`步行約 ${g.walk} 分鐘`, `${g.walk} min walk`)}</span></div></div>`;
  if (g.loaded && !lv.length) {
    return `<details class="stop compact" aria-label="${esc(nm(g.name))}"><summary>${head}<p class="idle-line">${all.some(r => r.err) ? L(`暫時攞唔到班次 · ${all.length} 條路線`, `Times unavailable · ${all.length} routes`) : L(`暫時冇班次 · ${all.length} 條路線`, `No departures now · ${all.length} routes`)}</p></summary>${idle.map(r => rowHtml(g, r)).join('')}</details>`;
  }
  // 一個站太多路線：先列頭幾條，其餘撳開先睇
  const cut = !showAll && !filt && lv.length > FEW_ROWS + 1 ? FEW_ROWS : lv.length;
  // 揀最快趕得切嗰幾條（揀定就唔再變，免得撳緊跳位），常用路線一定喺度
  if (cut < lv.length && !(g.top && lv.filter(r => g.top.has(fid(r))).length >= Math.min(cut, 3))) {
    const soon = r => { const nd = needMin(g, r); return live(r).find(e => mins(e.t) >= nd)?.t ?? Infinity; };
    g.top = new Set([...lv].sort((a, b) => isFav(fid(b)) - isFav(fid(a)) || soon(a) - soon(b)).slice(0, cut).map(fid));
  }
  const inTop = r => cut === lv.length || g.top.has(fid(r)) || isFav(fid(r)), head5 = lv.filter(inTop), rest = lv.filter(r => !inTop(r));
  const body = !g.loaded ? '<div class="skel"></div><div class="skel"></div>'
    : head5.map(r => rowHtml(g, r)).join('') + (rest.length ? `<details class="more" data-k="r"><summary>${L(`仲有 ${rest.length} 條路線`, `${rest.length} more routes`)}${icon.down}</summary>${rest.map(r => rowHtml(g, r)).join('')}</details>` : '') + (idle.length && (showAll || filt) ? `<details class="more"><summary>${L(`另外 ${idle.length} 條路線暫無班次`, `${idle.length} more routes with no departures`)}</summary>${idle.map(r => rowHtml(g, r)).join('')}</details>` : '');
  return `<section class="stop" id="g${i}" aria-label="${esc(nm(g.name))}">${head}${body}</section>`;
}
const dk = d => d.classList.contains('compact') ? '#c' : d.dataset.k ? '#' + d.dataset.k : '';
// 郊區 500 米內冇車站：講最近嗰個喺邊，唔好淨係話冇
function farStop(){
  const s = stopsWithin(S.here, 5000)[0]; if (!s) return L('5 公里內都冇車站，可以搜尋另一個地方。', 'No stops within 5 km. Try searching another place.');
  const n = esc(nm(S.DB.stopList[s.id].name)), km = s.d < 1000 ? L(`${Math.round(s.d / 10) * 10} 米`, `${Math.round(s.d / 10) * 10} m`) : L(`${(s.d / 1000).toFixed(1)} 公里`, `${(s.d / 1000).toFixed(1)} km`);
  return L(`最近嘅車站係${n}，直線距離約 ${km}。`, `The nearest stop is ${n}, about ${km} away in a straight line.`);
}
export function render(){
  const st = $('nstatus'), bd = $('board');
  if (!st || holding(render)) return;
  if (!S.here) {
    st.innerHTML = '';
    if ($('nfilt')) $('nfilt').hidden = true;
    bd.innerHTML = '';
    return;
  }
  const ae = document.activeElement, focusKey = bd.contains(ae) ? (ae.dataset.fav ? 'f:' + ae.dataset.fav : ae.dataset.row ? 'r:' + ae.dataset.row : '') : '';
  const open = new Set([...bd.querySelectorAll('details[open]')].map(d => d.closest('[aria-label]')?.getAttribute('aria-label') + dk(d)));
  rowsById = new Map();
  const n = groups.length;
  const radSel = `<label class="rad"><span class="sr">${L('範圍', 'Radius')}</span><select id="rad">${RADII.map(r => `<option value="${r}"${String(S.set.radius) === String(r) ? ' selected' : ''}>${r === 'auto' ? L('自動範圍', 'Auto') : r + L(' 米', ' m')}</option>`).join('')}</select></label>`;
  const adv = n && (showAll || String(S.set.radius) !== 'auto');      // 範圍、篩選路線：睇全部車站先需要
  let h = adv ? `<div class="status"><div class="st-l"><b>${n ? L(`${effR} 米內 ${n} 個站`, `${n} stop${n === 1 ? '' : 's'} · ${effR} m`) : L(`${effR} 米內冇車站`, `No stops within ${effR} m`)}</b>${note ? `<span class="wide">${esc(note)}</span>` : ''}</div>${radSel}</div>` : '';
  if (S.here.mode === 'gps' && S.here.acc > 50) h += `<div class="notice gpsn"><p>${L(`定位誤差 ±${Math.round(S.here.acc)} 米，車站可能唔準`, `Accuracy ±${Math.round(S.here.acc)} m. Stops may be off`)}${S.here.acc > 800 ? `<br><small>${L('誤差咁大，多數係手機冇開「精確位置」：iPhone 去 設定 → 私隱與保安 → 定位服務 → Safari 網站 → 開「精確位置」；Android 去 設定 → 位置 → 開「Google 定位準確度」。', 'This usually means Precise Location is off: iPhone Settings → Privacy & Security → Location Services → Safari Websites → Precise Location.')}</small>` : ''}</p><div><button class="btn-d sm" data-fix="map" type="button">${L('地圖揀位置', 'Pick on map')}</button><button class="btn-d sm" data-fix="search" type="button">${L('搜尋', 'Search')}</button></div></div>`;
  if (mode !== 'map' && n) {
    const door = doorMin(S.here), rows = shownGroups().flatMap(g => [...g.rows.values(), ...g.dyn].map(r => [g, r]));
    const missed = rows.some(([g, r]) => { const l = live(r), nd = needMin(g, r); return l.length > 1 && mins(l[0].t) < nd && l.some(e => mins(e.t) >= nd); });
    const parts = [door ? L(`大字係車幾時到；出門時間已包落樓 ${door} 分鐘`, `Big number: when it arrives. Leave times include ${door} min to get downstairs`) : '', missed ? L('劃咗線嗰班趕唔切', 'Struck through: too soon to catch') : ''].filter(Boolean);
    if (parts.length) h += `<p class="legend">${parts.join(L('；', '; '))}</p>`;
  }
  if (document.activeElement?.id !== 'rad') st.innerHTML = h;     // 用家揀緊範圍就唔好重畫
  paintLoc(); paintNearFilter();
  const full = mode === 'map' && !WIDE.matches, showMap = mode === 'map' || WIDE.matches;
  $('nmap').hidden = !showMap;
  // 地圖模式：收埋下面嘅車站列表（撳圖釘先跳去列表），地圖填滿畫面，唔使喺地圖上面碌頁面
  bd.hidden = full; document.body.classList.toggle('mapmode', full && !$('v-near').hidden);
  if (showMap && !$('v-near').hidden) drawMap();
  const cards = shownGroups().map((g, i) => groupHtml(g, i)).filter(Boolean), few = !showAll && !filtering() && groups.length > shownGroups().length;
  bd.innerHTML = cards.length ? cards.join('') + (few ? `<button class="btn-d big" id="allStops" type="button">${L(`睇全部 ${groups.length + hiddenN} 個車站`, `See all ${groups.length + hiddenN} stops`)}</button>` : hiddenN && !filtering() ? `<button class="btn-d big" id="moreStops" type="button">${L(`仲有 ${hiddenN} 個車站，顯示更多`, `${hiddenN} more stops. Show more`)}</button>` : showAll && !filtering() && groups.length > FEW ? `<button class="btn-d big" id="fewStops" type="button">${L('只睇最近 3 個站', 'Nearest 3 stops only')}</button>` : '')
    : filtering() && n ? `<div class="hero"><h1>${L('冇符合篩選嘅路線', 'No matching routes')}</h1><p>${L('附近呢幾個站冇符合條件嘅班次，可以清除篩選或者擴大範圍。', 'None of the nearby stops match your filter.')}</p><button class="btn-d" id="clrNearFilt" type="button">${L('清除篩選', 'Clear filter')}</button></div>`
    : `<div class="hero"><h1>${L('附近冇車站', 'No stops nearby')}</h1><p>${farStop()}</p></div>`;
  if (focusKey) { const el = focusKey.startsWith('f:') ? bd.querySelector(`[data-fav="${CSS.escape(focusKey.slice(2))}"]`) : bd.querySelector(`[data-row="${CSS.escape(focusKey.slice(2))}"]`); el?.focus({preventScroll: true}); }
  for (const d of bd.querySelectorAll('details')) if (open.has(d.closest('[aria-label]')?.getAttribute('aria-label') + dk(d))) d.open = true;
}

// 同一時間只畫一次：之前兩次重畫撞埋，第二次會刪咗第一個地圖，第一次再加掣就出錯，成個地圖變「載入唔到」
let mapBusy = false, mapAgain = false;
async function drawMap(){
  if (mapBusy) { mapAgain = true; return; }
  mapBusy = true;
  try { await drawMapOnce(); } finally { mapBusy = false; if (mapAgain) { mapAgain = false; drawMap(); } }
}
async function drawMapOnce(){
  const el = $('nmap');
  // 地圖高度 = 畫面剩低嘅位（扣除上面嘅控制同底部選單）
  if (WIDE.matches) el.style.height = '';
  else {
  const absTop = el.getBoundingClientRect().top + scrollY, tabsH = $('tabs').offsetHeight || 64;
  el.style.height = Math.max(300, Math.round((window.visualViewport?.height || innerHeight) - absTop - tabsH - 32)) + 'px';
  }
  try {
    if (!map || !el._map) {
      map = await makeMap(el, S.here, 17); lastView = ''; panned = false;
      map.on('dragstart zoomstart', e => { if (!map._auto) panned = true; });
      // 「回到我嘅位置」掣
      const Back = window.L.Control.extend({options: {position: 'bottomright'}, onAdd(){
        const b = window.L.DomUtil.create('button', 'map-me');
        b.type = 'button'; b.setAttribute('aria-label', L('回到我嘅位置', 'Back to my location')); b.innerHTML = icon.gps;
        window.L.DomEvent.disableClickPropagation(b);
        b.onclick = () => { panned = false; lastView = ''; drawMap(); };
        return b; }});
      new Back().addTo(map);
    }
    map.invalidateSize();
    // 用家自己拖過或者縮放過地圖：位置有少少跳動唔好扯返轉頭（以前一隻手指拖兩下就俾佢彈返）
    const vk = S.here.lat.toFixed(5) + S.here.lng.toFixed(5) + effR;
    const far = viewAt && dist(viewAt, S.here) > 300;
    if (vk !== lastView && (!panned || far || viewR !== effR)) {
      lastView = vk; viewAt = {lat: S.here.lat, lng: S.here.lng}; viewR = effR; panned = false;
      map._auto = true; map.setView([S.here.lat, S.here.lng], effR <= 100 ? 18 : effR <= 300 ? 17 : 16); map._auto = false;
    }
    const Lf = window.L;
    map.eachLayer(l => { if (l._hk) map.removeLayer(l); });
    const add = l => { l._hk = 1; l.addTo(map); return l; };
    add(Lf.circle([S.here.lat, S.here.lng], {radius: effR, color: '#2f7de1', weight: 1.5, opacity: .55, fillOpacity: .04}));
    if (S.here.mode === 'gps' && S.here.acc > 15) add(Lf.circle([S.here.lat, S.here.lng], {radius: S.here.acc, color: '#3aa0ff', weight: 1, dashArray: '4 4', fillOpacity: .05, interactive: false}));
    if (!map._tapSet) {
      map._tapSet = true;
      // 撳地圖：彈出「設為我嘅位置」，唔會一撳就改，免得拖地圖時誤觸
      map.on('click', ev => {
        const pp = Lf.popup({closeButton: false, className: 'setpop'}).setLatLng(ev.latlng)
          .setContent(`<button type="button" class="btn-y sm">${L('設為我嘅位置', 'I’m here')}</button>`).openOn(map);
        pp.getElement()?.querySelector('button')?.addEventListener('click', () => { map.closePopup(); stopGps(); setHere({lat: ev.latlng.lat, lng: ev.latlng.lng, label: L('地圖上揀嘅位置', 'Point on map'), mode: 'manual'}); });
      });
    }
    add(Lf.marker([S.here.lat, S.here.lng], {icon: youIcon(), interactive: false}));
    groups.forEach((g, i) => add(Lf.marker([g.loc.lat, g.loc.lng], {icon: pin(String(i + 1), g.rail ? 'rail' : '')}).on('click', () => {
      mode = 'list'; store.set('nearMode', mode); const more = i >= shownGroups().length; if (more) showAll = true; paintCtrl(); render();
      // 上面嗰啲站嘅班次陸續載入會推低版面：載入完再對準一次
      const to = () => document.getElementById('g' + i)?.scrollIntoView({block: 'start'});
      setTimeout(to, 50); if (more) refresh(true).then(() => { if (mode === 'list') setTimeout(to, 60); });
    })));
  } catch (e) { console.error('drawMap', e); el.innerHTML = `<p class="loading">${L('地圖載入唔到（可能冇網絡）', 'Map unavailable (offline?)')}</p>`; }
}

/* ---------- 撳一行 ---------- */
const favDesc = ({g, row}) => row.kind === 'bus' ? {kind: 'bus', key: row.key, co: row.srcs[0].co, stop: row.srcs[0].stop, seq: row.srcs[0].seq, srcs: row.srcs.map(s => ({co: s.co, stop: s.stop, seq: s.seq, key: s.key}))}
  : row.kind === 'mtr' ? {kind: 'mtr', line: row.line, sta: row.sta, dir: row.dir, dest: row.dest} : {kind: 'lrt', stop: g.stops[0], route: row.route, dest: row.dest};
function onBoardClick(e){
  const r = e.target.closest('[data-row]');
  if (!r) return;
  const x = rowsById.get(r.dataset.row);
  if (!x) return;
  const fav = {id: r.dataset.row, desc: favDesc(x)};
  if (x.row.kind === 'bus') { rowSheet(x.g, x.row.key, x.row.srcs[0], [...x.row.cos], live(x.row), x.row.note, fav); return; }
  const src = railEntry(x.g, x.row);
  if (!src) { toast(L('暫時搵唔到呢班車嘅路線資料', 'Route details unavailable')); return; }
  rowSheet(x.g, src.key, src, [src.co], live(x.row), x.row.note, fav);
}
// 港鐵／輕鐵行：搵返對應嘅路線（綫、方向、目的地）
function railEntry(g, row){
  for (const id of g.stops) for (const e of S.IDX.get(id) || []) {
    const r = S.DB.routeList[e.key], st = r.stops[e.co];
    if (row.kind === 'mtr' && e.co === 'mtr' && r.route === row.line && e.seq < st.length - 1) {
      if (row.dir && !(r.bound.mtr || '').startsWith(row.dir === 'UP' ? 'U' : 'D')) continue;
      if (row.dest && !st.slice(e.seq + 1).includes(row.dest)) continue;
      return {key: e.key, co: 'mtr', stop: id, seq: e.seq};
    }
    if (row.kind === 'lrt' && e.co === 'lightRail' && r.route === row.route && e.seq < st.length - 1 && (!row.dest || r.dest.zh === row.dest.zh)) return {key: e.key, co: 'lightRail', stop: id, seq: e.seq};
  }
  return null;
}
function rowSheet(g, key, s, cos, list, note, fav){
  const r = S.DB.routeList[key], st = r.stops[s.co], si = stopServiceInfo(r, s.co, s.seq);
  const opts = st.slice(s.seq + 1).map((id, k) => `<option value="${s.seq + 1 + k}">${esc(stopName(id))}</option>`).join('');
  openSheet(`<div class="sh-head">${tilesFor(r)}<div><b>${L('往', 'To')} ${esc(nm(r.dest))}</b><small>${esc(nm(g.name))} · ${cos.map(coName).join(' + ')}</small></div></div>
    ${si ? `<p class="sh-hrs${si.nearLast ? ' warn' : ''}">${L('頭班', 'First')} ${si.approx ? '≈' : ''}${si.first} · ${L('尾班', 'Last')} ${si.approx ? '≈' : ''}${si.overnight ? L('翌日 ', 'next day ') : ''}${si.last}${si.nearLast ? ' · ' + L('就快尾班車', 'near last dep.') : ''}${si.night ? ' · ' + L('今晚通宵行車', 'running all night tonight') : ''}</p>` : ''}
    <div class="sh-etas">${list.length ? list.slice(0, 3).map(e => `<span class="${e.sched ? 'sched' : ''}"><b>${mins(e.t) <= 0 ? L('即將', 'now') : mins(e.t) >= 60 ? hhmm(e.t) : mins(e.t) + L(' 分', ' min')}</b><small>${hhmm(e.t)}</small></span>`).join('') : `<span class="none">${esc(note || L('暫無班次', 'No service'))}</span>`}</div>
    <label class="fld"><span>${L('喺邊個站落車？（可以唔揀）', 'Get off at (optional)')}</span><select id="alight"><option value="">${L('未決定', 'Not sure yet')}</option>${opts}</select></label>
    <div class="sh-btns"><button class="btn-y big" id="goTrip" type="button">${icon.door}<span>${L('出門倒數', 'Leave countdown')}</span></button>
    <div class="links"><button class="lk" id="favRow" type="button"></button><button class="lk" id="seeRoute" type="button">${L('睇成條路線', 'Whole route')}${icon.chev}</button></div></div>`, card => {
    const fb = card.querySelector('#favRow'), pf = () => { const y = isFav(fav.id); fb.innerHTML = `${icon.star(y)}${y ? L('已加入常用', 'Pinned') : L('加入常用', 'Pin')}`; fb.setAttribute('aria-pressed', String(y)); };
    pf(); fb.onclick = () => { toggleFav(fav.id, fav.desc); pf(); };
    card.querySelector('#seeRoute').onclick = () => closeSheet(() => openRoute(key, s.stop));
    card.querySelector('#goTrip').onclick = () => {
      const a = card.querySelector('#alight').value;
      closeSheet(() => startTrip({from: S.here ? {lat: S.here.lat, lng: S.here.lng, label: S.here.label} : null, walk0: g.walk + doorMin(S.here), door: doorMin(S.here),
        legs: [{key, co: s.co, board: s.stop, bseq: s.seq, alight: a ? st[+a] : null, aseq: a ? +a : null}], walkEnd: 0,
        to: a ? {label: stopName(st[+a]), ...stopLoc(st[+a])} : null}));
    };
  });
}
