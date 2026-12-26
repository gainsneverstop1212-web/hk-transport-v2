// 港住走 · 首頁：最大嗰個數就係「幾時出門」
import {S, $, esc, store, L, mins, hhmm, now, setFlaps, dayIdx, dist, routeLabel, rideName, lastDepAt, money, toast, icon} from './core.js';
import {openMeet, meetSoon} from './meet.js';
import {openLast} from './lastcall.js';
import {openMorning, morningRow, morningHero, atNight} from './morning.js';
import {on, holding, go, places, placeList, favs} from './ui.js';
import {planTrip, missPlan, toTrip, planTo, lastTonight, nightOf, tunTxt} from './plan.js';
import {pickPlace, setPlace, editPlaces, loadFavEta, favRows, openFav} from './saved.js';
import {startTrip, tripCard, openTrip, cancelTrip} from './trip.js';
import {dueCommute, fmtMin} from './habit.js';
import {badLines, legLine, lineText, watchLines} from './alerts.js';
import {wxLine} from './wx.js';
import {rainAt} from './rain.js';

/* ---------- 上次嘅答案：再開 app 先顯示，同時攞最新班次 ---------- */
const SNAP = 'lastPlan', SNAP_MAX = 15 * 60000;
function saveSnap(){
  if (!smart?.gps || !smart.opts[0]?.legs.length) return;
  store.set(SNAP, {at: now(), t: {id: smart.t.id, label: smart.t.label, lat: smart.t.lat, lng: smart.t.lng}, from: smart.from, opts: smart.opts}, true);
}
// 仲啱用先攞返：同一個目的地、差唔多同一個起點、15 分鐘內，而且未到出門時間
function loadSnap(t){
  const s = store.get(SNAP, null), age = s ? now() - s.at : -1;
  if (!S.here || age < 0 || age > SNAP_MAX || s.t?.id !== t.id || dist(s.t, t) > 50 || dist(s.from, S.here) > 150) return null;
  const ok = o => o.legs?.length && o.leaveT > now() && o.legs.every(l => { const st = S.DB.routeList[l.key]?.stops[l.co]; return st && st[l.bseq] === l.board && st[l.aseq] === l.alight; });
  const bad = badLines(), opts = (s.opts || []).filter(ok);
  if (!opts.length || opts[0].legs.some(l => bad.has(legLine(l)))) return null;
  return {t, from: s.from, opts, i: 0, picked: null, gps: true, avoided: null, stuck: null, prov: {at: s.at}};
}

let smart = null, smartAt = 0, busy = false, again = false, manual = null, sig = '', sigM = '', sigP = '', flapT = '', rain = null;

export function initHome(){
  $('today').addEventListener('click', onClick);
  $('today').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-fid]')) { e.preventDefault(); onClick(e); } });
  on('triptick', () => { if (!$('v-near').hidden && !document.hidden) paintRun(); });
  on('tripstart', () => draw()); on('tripend', () => { sig = ''; flapT = ''; draw(); });
  on('favs', () => pins()); on('here', () => pins());
  const redo = () => { smartAt = 0; draw(); };
  on('places', redo); on('wx', redo); on('alerts', redo); on('fareType', redo); on('net', () => draw());
  on('here', () => { if (!smart?.gps) redo(); else draw(); });      // 郁咗好遠或者轉咗地點，draw 會自己重計
  on('alt', () => altRoute()); on('morning', () => paint(target())); on('goto', k => { manual = k; redo(); });
  on('tab', t => { if (t === 'near') { draw(); pins(); } });
  setInterval(() => { if (!$('v-near').hidden && !document.hidden) { draw(); pins(); } }, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('v-near').hidden) draw(); });
  draw(); pins();
}

/* ---------- 常用路線：出門答案下面即刻見到，最近嘅 3 條 ---------- */
const PINS = 3;
async function pins(){
  const el = $('hFav'); if (!el || $('v-near').hidden) return;
  el.hidden = !favs.size;
  if (!favs.size) { el.innerHTML = sigP = ''; return; }
  const put = () => {
    if (holding(pins)) return;
    const h = `<div class="sec-h"><h2 class="sec">${L('常用路線', 'Pinned routes')}</h2>${favs.size > PINS ? `<button class="lk" type="button" data-h="favs">${L(`全部 ${favs.size} 條`, `All ${favs.size}`)}${icon.chev}</button>` : ''}</div><div class="favs">${favRows(PINS)}</div>`;
    if (h !== sigP) { sigP = h; el.innerHTML = h; }
  };
  put(); await loadFavEta(); put();
}
/* ---------- 行程進行緊：首頁直接顯示佢 ---------- */
function paintRun(){
  const c = tripCard(), el = $('home'); if (!c || !el) return false;
  const num = /^[\d:]+$/.test(c.big), key = 'run|' + [c.label, c.alert, c.lines.join('|').replace(/<b class="dyn-m">\d+<\/b>/g, ''), num, isOff()].join('§');
  if (sig !== key) {
    if (holding(paintRun)) return true;
    sig = key; sigM = ''; $('hMore').innerHTML = '';
    el.innerHTML = `<section class="smart run">${isOff() ? `<p class="wx wx-amber" role="status"><span>${L('而家冇網絡，班次未必準。', 'You’re offline. Times may be wrong.')}</span></p>` : ''}<p class="sm-to">${L('行程進行緊', 'Trip in progress')}</p>${c.alert ? `<p class="trip-alert" role="alert">${esc(c.alert)}</p>` : ''}<h2>${esc(c.label)}</h2><div class="${num ? 'flaps' : 'trip-word'}" id="hRun" aria-hidden="true"></div>
      <div class="trip-lines">${c.lines.map(x => `<p>${x}</p>`).join('')}</div><button class="btn-y big" type="button" data-h="run">${L('打開倒數', 'Open countdown')}</button><div class="links"><button class="lk" type="button" data-h="end">${L('結束行程', 'End trip')}</button></div></section>`;
  }
  const f = $('hRun'); if (num) setFlaps(f, c.big); else if (f.textContent !== c.big) f.textContent = c.big;
  flapT = '';
  return true;
}

/* ---------- 去邊 ---------- */
const allPlaces = placeList;                        // 名同次序都可以自訂
function target(){
  const list = allPlaces(), h = new Date(now() + 288e5).getUTCHours(), wd = dayIdx();   // 公眾假期當星期日
  // 冇俾定位權限：去公司就當由屋企出發，返屋企就當由公司出發，唔使掛住一句「撳定位」
  const other = x => { if (S.here || !store.get('gpsDenied')) return null; const f = list.find(y => y[0] === (x[0] === 'home' ? 'work' : 'home')); return f && dist(f[2], x[2]) > 300 ? {lat: f[2].lat, lng: f[2].lng, label: f[1], kind: f[0]} : null; };
  const as = x => { if (!x) return x; const f = other(x); return {...x[2], id: x[0], label: x[1], ...(f ? {from: f, guess: true} : {})}; };
  if (manual) { const m = list.find(x => x[0] === manual); if (m) return as(m); manual = null; }
  // 學識咗嘅通勤習慣排第一：而家係平時出門前後，就直接計去嗰度
  const c = dueCommute();
  if (c) { const same = list.find(x => dist(x[2], c.to) < 350); return {...c.to, id: same?.[0] || '', label: same?.[1] || c.label, habit: c, from: c.from}; }
  const far = x => x && !(S.here && dist(S.here, x[2]) < 400);
  const home = list.find(x => x[0] === 'home'), work = list.find(x => x[0] === 'work');
  if (far(work) && wd >= 1 && wd <= 5 && h >= 5 && h < 12) return as(work);
  if (far(home)) return as(home);
  if (home && S.here && atNight()) return null;                 // 夜晚已經喺屋企：唔會叫你即刻返公司，改為睇聽日
  return far(work) ? as(work) : null;
}

/* ---------- 計 ---------- */
// 個答案係唔係由第二度出發：手動轉咗地點，或者 GPS 行開咗 150 米
const movedFrom = from => !!(S.here && from && (dist(from, S.here) > 150 || (S.here.label || '') !== (from.label || '')));
const optSig = o => o.legs.map(l => l.key + '@' + l.board).join('|');
async function draw(){
  if (paintRun()) return;
  const t = target();
  if (!t) { smart = null; paint(null); return; }
  if (!S.here && !t.from) { smart = null; paint(t); return; }
  let cur = smart && smart.t.id === t.id && smart.t.label === t.label ? smart : null;
  const moved = cur && movedFrom(cur.from);
  if (moved && (S.here.mode === 'manual' || dist(cur.from, S.here) > 1000)) cur = smart = null;   // 舊答案係由第二度出發，唔可以再顯示
  const o = cur?.opts[cur.i], gone = o && o.legs.length && o.leaveT < now() - 30000;
  if (!cur || Date.now() - smartAt > 75000 || (moved && Date.now() - smartAt > 20000) || (gone && Date.now() - smartAt > 15000)) {
    if (busy) { again = true; if (!cur) paint(t, true); }
    else {
      busy = true; smartAt = Date.now();
      if (!cur) { smart = loadSnap(t); paint(t, !smart); }
      let qT = 0;
      try {
        // 未定位但係學識咗嘅通勤：用平時嘅起點計（通常係屋企）
        const from = S.here ? {lat: S.here.lat, lng: S.here.lng, label: S.here.label, kind: S.here.kind || null, noDoor: !!S.here.noDoor, mode: S.here.mode || null, acc: S.here.acc || null} : {...t.from, label: t.from.label || L('平時起點', 'Usual start')};
        // 路線出事：揀一個唔經受影響路線嘅方案排頭
        const bad = badLines(), opt = {loose: bad.size > 0, wait: 8000}, hit = x => x.legs.map(legLine).filter(k => bad.has(k));
        const build = all => {
        const rides = all.filter(x => x.legs.length), ok = easier(rides.filter(x => !hit(x).length)), best = rides[0];
        const lead = all[0] && !all[0].legs.length ? all[0] : ok || best;
        const opts = [lead, ...all.filter(x => x !== lead)].filter(Boolean).slice(0, 3);
        const was = (smart || cur)?.picked, keep = was ? opts.findIndex(x => optSig(x) === was) : -1;
        return {t, from, opts, i: Math.max(0, keep), picked: keep >= 0 ? was : null, gps: !!S.here,
          avoided: best && ok && best !== ok && hit(best).length ? hit(best) : null, stuck: best && !ok ? hit(best) : null};
        };
        const same = () => { const x = target(); return x && x.id === t.id && x.label === t.label && !(S.here && dist(from, S.here) > 150); };
        // 夠快嘅網絡唔使見到估計答案，費事閃一閃
        if (!smart) opt.onQuick = l => { qT = setTimeout(() => { if (!smart && same()) { smart = {...build(l), prov: {}}; paint(target()); } }, 600); };
        const all = await planTrip(from, t, 6, opt).catch(() => { opt.failed = true; return []; });
        clearTimeout(qT);
        if (again && S.here && dist(from, S.here) > 150) smart = null;   // 計緊嗰陣轉咗地點：呢份唔要，跟住重計
        else if (opt.failed && smart?.prov?.at && smart.opts[smart.i].leaveT > now()) smart.prov.fail = true;   // 一個班次都攞唔到：上次嘅實時資料仲準過估計
        else { smart = build(all); if (opt.failed) smart.prov = {fail: true}; else saveSnap(); watchLines((smart.opts[smart.i]?.legs || []).map(legLine)); }
        const s0 = smart; if (s0 && opt.memo) Object.defineProperty(s0, 'memo', {value: opt.memo, configurable: true});
        if (s0?.opts?.length) missPlan(s0.opts[s0.i], s0.opts, s0.memo).then(m => { if (smart === s0) { s0.miss = m && {...m, of: s0.i}; paint(target()); } }).catch(() => {});
        if (opt.missed) smartAt = Date.now() - 55000;                    // 有班次攞唔到：20 秒後再試，唔使等 75 秒
      } finally { busy = false; clearTimeout(qT); }
      if (again) { again = false; smartAt = 0; setTimeout(draw, 0); }
    }
  }
  const p = S.here || t.from;
  rainAt(p).then(r => { if (JSON.stringify(r) !== JSON.stringify(rain)) { rain = r; paint(target()); } });
  paint(t, !smart);
}

/* ---------- 畫 ---------- */
const lk = (a, txt) => `<button class="lk" type="button" data-h="${a}">${txt}${icon.chev}</button>`;
function targetSeg(t){
  const l = allPlaces(); if (!l.length) return '';
  return `<div class="segrow"><div class="seg" role="group" aria-label="${L('去邊度', 'Where to')}">${l.map(([k, n]) => `<button type="button" data-h="to" data-k="${k}" aria-pressed="${t?.id === k}">${esc(n)}</button>`).join('')}${l.length === 1 ? `<button type="button" class="seg-add" data-h="set" data-k="${places.home ? 'work' : 'home'}">${places.home ? L('加公司／學校', 'Add work') : L('加屋企', 'Add home')}</button>` : ''}</div><button class="round" type="button" data-h="edit" aria-label="${L('自訂目的地', 'Edit places')}">${icon.pen}</button></div>`;
}
// 走甩咗會點：等用家知使唔使趕
function missLine(){
  const m = smart?.miss; if (!m || m.of !== smart.i || m.o.leaveT < now() - 30000) return '';
  const b = m.o.times[0], late = m.late <= 1 ? L('差唔多時間到', 'about the same arrival') : L(`遲 ${m.late} 分鐘到`, `${m.late} min later`);
  const how = m.same ? L(`有 ${hhmm(b.boardT)} 嗰班`, `take the ${hhmm(b.boardT)}`) : L(`改搭 ${esc(names(m.o))}`, `take ${esc(names(m.o))}`);
  return `<p class="missl${m.late >= 15 ? ' late' : ''}">${L(`走甩咗？${how}，${late}`, `Missed it? You can ${how}, ${late}`)}</p>`;
}
// 行程橫條：每段闊度跟時間比例
function bar(o){
  const seg = [], add = (m, txt, ride) => { if (m > 0) seg.push(`<span class="${ride ? 'ride' : ''}" style="flex:${Math.max(1, m)} 1 0">${txt}</span>`); };
  const m0 = Math.round((o.times[0].boardT - o.leaveT) / 60000);
  const dr = o.legs.length > 1 ? 0 : Math.min(o.door || 0, m0);       // 轉車嘅方案唔夠位，落樓時間寫喺下面
  if (dr) add(dr, L(`<em>落樓 </em>${dr}`, `<em>Lift </em>${dr}`));
  add(m0 - dr, L(`<em>行 </em>${m0 - dr}`, `<em>Walk </em>${m0 - dr}`));
  o.legs.forEach((l, i) => {
    const tm = o.times[i];
    if (i) { const g = Math.round((tm.boardT - o.times[i - 1].alightT) / 60000); add(g, o.legs.length > 3 ? '' : L(`<em>轉 </em>${g}`, `${g}`)); }      // 四程車唔夠位，轉車時間喺詳情睇
    const m = Math.max(1, Math.round((tm.alightT - tm.boardT) / 60000));
    add(m, o.legs.length > 1 ? esc(routeLabel(S.DB.routeList[l.key])) : `<b>${esc(L(routeLabel(S.DB.routeList[l.key]), l.co === 'mtr' ? S.DB.routeList[l.key].route : routeLabel(S.DB.routeList[l.key])))}</b><i>${/\w$/.test(routeLabel(S.DB.routeList[l.key])) ? '· ' : ''}${L(`${m} 分`, `${m} min`)}</i>`, true);
  });
  const end = Math.round((o.arriveT - o.times[o.times.length - 1].alightT) / 60000);
  add(end, L(`<em>行 </em>${end}`, `<em>Walk </em>${end}`));
  return `<div class="trip-bar"><div class="bar${o.legs.length > 1 ? ' many' : ''}" aria-hidden="true">${seg.join('')}</div><div class="ends"><span><b>${hhmm(o.leaveT)}</b> ${L('出門', 'leave')}</span><span>${L('約', 'about')} <b>${hhmm(o.arriveT)}</b> ${L('到', 'arrive')}</span></div>${o.legs.length > 1 && o.door ? `<p class="bar-n">${L(`頭嗰段已包落樓等𨋢 ${o.door} 分鐘`, `First walk includes ${o.door} min to get downstairs`)}</p>` : ''}</div>`;
}
// 「轉 1 次 · $13.4 · 全程 24 分鐘」
function facts(o){
  const x = o.legs.length - 1, m = Math.round((o.arriveT - o.leaveT) / 60000);
  return [x < 0 ? '' : x ? L(`轉 ${x} 次`, `${x} change${x > 1 ? 's' : ''}`) : L('直達', 'Direct'), o.legs.length && !o.fareUnknown && o.fare != null ? money(o.fare) : '', L(`全程 ${m} 分鐘`, `${m} min`), !o.tun && o.jam >= 3 ? L(`塞車多 ${o.jam} 分`, `+${o.jam} traffic`) : ''].filter(Boolean).join(' · ');
}
// 首頁淨係俾一個答案：遲唔過 3 分鐘到，但可以遲好多先出門，或者轉少啲車，梗係揀佢
// 得分：遲 1 分鐘出門 +1、少轉一次 +4；行多 1 分鐘 -0.7、遲 1 分鐘到 -1、貴 $3 -1。要贏成 6 分先換，費事個答案跳嚟跳去
function easier(l){
  const a = l[0]; let best = a, top = 6;
  for (const b of l.slice(1)) {
    const late = (b.arriveT - a.arriveT) / 60000; if (late > 3 || (b.unsure && !a.unsure)) continue;
    const s = (b.leaveT - a.leaveT) / 60000 + (a.legs.length - b.legs.length) * 4 - (b.walkSum - a.walkSum) * .7 - late - (a.fareUnknown || b.fareUnknown ? 0 : (b.fare - a.fare) / 3);
    if (s >= top) { best = b; top = s; }
  }
  return best;
}
const names = o => o.legs.length ? o.legs.map(l => routeLabel(S.DB.routeList[l.key])).join(L(' 轉 ', ' then ')) : L('行過去', 'Walk');
// 今晚最遲幾點走：行開 150 米左右先重新計
let late = null, lateJob = null;
const lateKey = t => [nightOf(), S.here.lat.toFixed(3), S.here.lng.toFixed(3), t.lat, t.lng].join('|');
function askLate(t, key){
  if (lateJob) return;
  lateJob = lastTonight({lat: S.here.lat, lng: S.here.lng, label: S.here.label, noDoor: true}, t).then(x => { late = {key, x}; }).catch(() => { late = {key, x: null}; })
    .finally(() => { lateJob = null; if (late?.x?.t) paint(target()); });
}
function infoCard(t){
  const rows = [], mt = meetSoon(); let line = '', lateRow = false;
  if (mt) rows.push(`<button class="tool-r" type="button" data-h="meet"><span class="plc-t"><b>${esc(mt.title)}</b><small>${esc(mt.sub)}</small></span>${icon.chev}</button>`);
  if (rain?.b?.length) {
    const wet = rain.b.findIndex(x => x.mm >= .2), top = Math.max(2, ...rain.b.map(x => x.mm));
    const head = wet < 0 ? L('未來兩個鐘冇雨', 'Dry for the next two hours') : wet === 0 ? L('就快落雨或者落緊，帶遮', 'Rain now or very soon. Take an umbrella') : L(`${hhmm(rain.b[wet].t0)} 後有雨，帶遮`, `Rain after ${hhmm(rain.b[wet].t0)}. Take an umbrella`);
    rows.push(`<div class="info"><div><b>${head}</b><small>${L('你附近每半個鐘雨量，天文台預報', 'Half-hourly rain near you, HKO forecast')}</small></div>
      <div aria-hidden="true"><div class="rainb" style="--n:${rain.b.length}">${rain.b.map(x => `<i class="${x.mm >= .2 ? '' : 'dry'}" style="height:${x.mm >= .2 ? Math.round(12 + 32 * x.mm / top) : 4}px"></i>`).join('')}</div><div class="rl"><span>${hhmm(rain.b[0].t0)}</span><span>${hhmm(rain.b[rain.b.length - 1].t1)}</span></div></div></div>`);
  } else if (rain?.wet) line = `<p class="fc">${L(`${rain.wet.zh}過去一個鐘落咗 ${rain.wet.mm} 毫米雨，帶遮`, `${rain.wet.mm} mm of rain in ${rain.wet.en} in the past hour. Take an umbrella`)}</p>`;
  else if (rain?.text) line = `<p class="fc">${L('天文台：', 'HKO: ')}${esc(rain.text)}</p>`;
  rows.push(morningRow());
  const h = new Date(now() + 288e5).getUTCHours();
  // 撳入去係「散水時間」返屋企嗰頁，所以淨係返屋企先寫，兩邊用同一個計法
  if (t.id === 'home' && S.here && (h >= 17 || h < 3)) {
    const k = lateKey(t), best = late?.key === k && late.x?.t > now() ? late.x : null;
    if (late?.key !== k) askLate(t, k);
    if (best) { const left = mins(best.t); rows.push(`<button class="info" type="button" data-h="last"><div><b class="${left < 45 ? 'late' : ''}">${left < 45 ? L('就快冇車，要出門喇', 'Last departures soon') : L(`今晚最遲幾點出門去${esc(t.label)}`, `Latest you can leave for ${esc(t.label)}`)}</b><small>${L(`搭 ${esc(names(best.o))}，已預鬆啲`, `By ${esc(names(best.o))}, with some margin`)}</small></div><span class="v">${hhmm(best.t)}</span>${icon.chev}</button>`); lateRow = true; }
  }
  // 上面嗰行撳入去就係散水時間：唔使再多一行
  if (!lateRow && (h >= 18 || h < 2)) rows.push(`<button class="tool-r" type="button" data-h="last"><span class="plc-t"><b>${L('散水時間', 'Last call')}</b><small>${L('同朋友出街？睇每個人最遲幾點走', 'Out with friends? See when each of you must leave')}</small></span>${icon.chev}</button>`);
  return (rows.some(Boolean) ? `<section class="card">${rows.join('')}</section>` : '') + line;
}
const isOff = () => !navigator.onLine || !S.online;
function paint(t, loading){
  const el = $('home'); if (!el || tripCard()) return;
  let h = '', big = '', m = '';
  if (!t) {
    // 未設定地點，或者已經喺屋企／公司附近
    const mh = atNight() && S.here && places.home && dist(S.here, places.home) < 400 ? morningHero() : null;
    if (mh) { big = mh.big; h = `<section class="smart">${targetSeg(null)}<p class="sm-to">${mh.day}${L('返工', ' · work')}</p>${mh.html}</section>`; }
    else     h = allPlaces().length ? `<section class="smart">${targetSeg(null)}<h2>${L('你已經到咗', 'You’re there')}</h2>${places.home && places.work ? `<p class="sm-to">${L('想去第二度，喺上面揀。', 'Pick another place above.')}</p>` : ''}<div class="links">${!places.work && allPlaces().length > 1 ? `<button class="lk" type="button" data-h="set" data-k="work">${L('設定公司／學校', 'Set Work or School')}${icon.chev}</button>` : !places.home ? `<button class="lk" type="button" data-h="set" data-k="home">${L('設定屋企', 'Set Home')}${icon.chev}</button>` : ''}${lk('plan', L('去其他地方', 'Go somewhere else'))}</div></section>`
      : `<section class="card setup"><button class="tool-r" type="button" data-h="set" data-k="home"><span class="plc-i">${icon.home}</span><span class="plc-t"><b>${L('設定屋企', 'Set Home')}</b><small>${L('之後一開就見到幾時要出門', 'Then see when to leave as soon as you open the app')}</small></span>${icon.chev}</button></section>`;      // 新用家：先俾佢睇附近有咩車，設定留喺一行
  } else if (!S.here && !t.from) h = `<section class="smart">${targetSeg(t)}<h2>${L(`去${esc(t.label)}`, `To ${esc(t.label)}`)}</h2><p class="sm-to">${L('撳下面「定位」，就計到幾時要出門。', 'Tap Locate below to see when to leave.')}</p></section>`;
  else if (loading && !smart) h = `<section class="smart">${targetSeg(t)}<p class="sm-to">${L(`去${esc(t.label)}`, `To ${esc(t.label)}`)}</p><h2>${L('計緊最快路線…', 'Finding the fastest trip…')}</h2></section>`;
  else if (smart) {
    const o = smart.opts[smart.i], hb = t.habit;
    const warn = smart.avoided ? L(`${smart.avoided.map(lineText).join('、')} 有交通消息，已改用其他路線`, `${smart.avoided.map(lineText).join(', ')} disrupted. Using another route`)
      : smart.stuck?.length ? L(`${smart.stuck.map(lineText).join('、')} 有交通消息，預多啲時間`, `${smart.stuck.map(lineText).join(', ')} disrupted. Allow extra time`) : '';
    const off = isOff() ? `<p class="wx wx-amber" role="status"><span>${L(`而家冇網絡。以下係 ${S.lastOk ? hhmm(S.lastOk) : smart.prov?.at ? hhmm(smart.prov.at) : '之前'} 嘅資料，未必準。`, `You’re offline. Times below are from ${S.lastOk ? hhmm(S.lastOk) : smart.prov?.at ? hhmm(smart.prov.at) : 'earlier'} and may be wrong.`)}</span></p>` : '';
    // 同一行寫清楚啲資料有幾新，唔會推低下面粒掣
    const pv = smart.prov && !isOff() ? smart.prov : null;
    const age = !pv ? '' : pv.at ? L(`${hhmm(pv.at)} 嘅資料，${pv.fail ? '網絡差，再試緊' : '更新緊…'}`, `from ${hhmm(pv.at)}, ${pv.fail ? 'weak signal, retrying' : 'updating…'}`) : pv.fail ? L('網絡差，暫時按時間表估', 'weak signal, timetable estimate') : L('先按時間表估，更新緊…', 'timetable estimate, updating…');
    const head = `${targetSeg(t)}${off}${warn ? `<p class="wx wx-red" role="status"><span>${esc(warn)}</span></p>` : ''}${wxLine()}<p class="sm-to">${S.here?.mode === 'manual' || t.guess ? L(`由${esc((t.guess ? t.from : S.here).label)}去${esc(t.label)}`, `From ${esc((t.guess ? t.from : S.here).label)} to ${esc(t.label)}`) : L(`去${esc(t.label)}`, `To ${esc(t.label)}`)}${age ? ` · <span class="prov" role="status">${age}</span>` : hb ? L(`，${hb.wk ? '平日' : '週末'}通常 ${fmtMin(hb.m)} 出門`, `, usually ${fmtMin(hb.m)}`) : ''}</p>`;
    if (!o) h = `<section class="smart">${head}<h2>${L('暫時搵唔到路線', 'No trip found right now')}</h2><div class="links">${lk('more', L('試下其他時間', 'Try another time'))}</div></section>`;
    else if (!o.legs.length) h = `<section class="smart">${head}<h1 class="say">${L(`行 ${o.walk0} 分鐘就到`, `${o.walk0} min walk`)}</h1><p class="lead">${L('咁近唔使搭車。', 'Close enough to walk.')}</p><div class="links">${lk('nav', L('步行導航', 'Directions'))}${lk('more', L('其他方案', 'Other options'))}</div></section>`;
    else {
      const lv = mins(o.leaveT), l0 = o.legs[0];
      big = lv <= 0 ? '' : lv >= 60 ? hhmm(o.leaveT) : String(lv);
      const h1 = lv <= 0 ? `<h1 class="say">${L('而家出門', 'Leave now')}</h1>` : `<h1 class="${lv >= 60 ? 'clk' : ''}"><span class="flaps" id="hFlap" aria-hidden="true"></span><span class="sr" id="hSr"></span><span class="w" aria-hidden="true">${lv >= 60 ? L('出門', 'Leave') : L('分鐘後<br>出門', 'min to<br>leave')}</span></h1>`;
      const tm = o.times[0];
      h = `<section class="smart">${head}${h1}<p class="lead">${L(`趕 <b>${hhmm(tm.boardT)}</b> 嘅 ${esc(rideName(S.DB.routeList[l0.key]))}`, `Catch the <b>${hhmm(tm.boardT)}</b> ${esc(rideName(S.DB.routeList[l0.key]))}`)}${tm.live ? '' : L('，時間係估計', ', estimated')}</p><p class="facts1">${facts(o)}</p>${o.tun ? `<p class="facts1 late">${esc(tunTxt(o))}</p>` : ''}${bar(o)}${missLine()}
        <button class="btn-y big" type="button" data-h="go">${L('開始出門倒數', 'Start countdown')}</button>${smart.opts.length > 1 ? '' : `<div class="links">${lk('more', L('其他方案', 'More options'))}</div>`}</section>`;
      // 上面已經係揀咗嗰個，下面淨係列其他
      if (smart.opts.length > 1) m += `<section class="card opts" aria-label="${L('其他方案', 'Other options')}">${smart.opts.map((x, i) => {
        if (i === smart.i) return '';
        const w = mins(x.leaveT);
        return `<button type="button" data-h="opt" data-i="${i}"><b>${esc(names(x))}</b><span class="t">${hhmm(x.arriveT)} <i>${L('到', 'arr')}</i></span><small>${w <= 0 ? L('而家出門', 'Leave now') : L(`${w} 分鐘後出門`, `Leave in ${w} min`)} · ${facts(x)}</small></button>`; }).join('')}${lk('more', L('更多方案', 'More options'))}</section>`;
    }
  }
  if (t) m += infoCard(t); else { const mr = big ? '' : morningRow(); if (mr) m += `<section class="card">${mr}</section>`; }      // 夜晚喺屋企：正正就係睇聽日嘅時候
  if (m !== sigM && !holding(draw)) { sigM = m; $('hMore').innerHTML = m; }
  if (h !== sig) {
    if (holding(draw)) return;
    sig = h; const y = el.querySelector('.seg')?.scrollLeft; el.innerHTML = h;
    const br = el.querySelector('.bar'); if (br && br.scrollWidth > br.clientWidth + 1) { br.classList.add('tight'); if (br.scrollWidth > br.clientWidth + 1) br.classList.add('xtight'); }      // 特大字加細手機放唔落：橫條只留數字
    const sg = el.querySelector('.seg'), on = sg?.querySelector('[aria-pressed=true]');
    if (y) sg && (sg.scrollLeft = y);
    else if (on && on.offsetLeft + on.offsetWidth > sg.clientWidth) sg.scrollLeft = on.offsetLeft - 40;      // 揀緊嗰個唔可以收埋喺右邊
    if ($('hFlap') && flapT) setFlaps($('hFlap'), flapT);      // 先放返舊數字，跟住先翻去新數字
  }
  if (big) { setFlaps($('hFlap'), big); $('hSr').textContent = big.includes(':') ? L(`${big} 出門`, `Leave at ${big}`) : L(`${big} 分鐘後出門`, `Leave in ${big} minutes`); }
  flapT = big;
}
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const walkUrl = (a, b) => IOS ? `https://maps.apple.com/?saddr=${a.lat},${a.lng}&daddr=${b.lat},${b.lng}&dirflg=w` : `https://www.google.com/maps/dir/?api=1&origin=${a.lat},${a.lng}&destination=${b.lat},${b.lng}&travelmode=walking`;
function onClick(e){
  const b = e.target.closest('[data-h],[data-fid]'); if (!b) return;
  const a = b.dataset.h;
  if (b.dataset.fid) { openFav(b.dataset.fid); return; }
  if (a === 'run') { openTrip(); return; }
  if (a === 'end') { cancelTrip(); return; }       // 忘記咗完結嘅行程唔會霸住首頁；撳錯可以還原
  if (a === 'favs') { go('saved'); return; }
  if (a === 'to') { manual = b.dataset.k; smartAt = 0; flapT = ''; draw(); }
  else if (a === 'edit') editPlaces();
  else if (a === 'set') pickPlace(b.dataset.k === 'home' ? L('設定屋企', 'Set Home') : L('設定公司／學校', 'Set Work or School'), p => setPlace(b.dataset.k, p), true);
  else if (a === 'opt' && smart) { smart.i = +b.dataset.i; smart.picked = optSig(smart.opts[smart.i]); paint(target()); const s0 = smart, i0 = smart.i; missPlan(s0.opts[i0], s0.opts, s0.memo).then(m => { if (smart === s0 && s0.i === i0) { s0.miss = m && {...m, of: i0}; paint(target()); } }).catch(() => {}); }
  else if (a === 'go' && smart) startTrip({...toTrip(smart.opts[smart.i], smart.from, smart.t), alts: {from: smart.from, to: smart.t}});
  else if (a === 'plan') go('plan');
  else if (a === 'meet') openMeet();
  else if (a === 'last') openLast();
  else if (a === 'morning') openMorning();
  else if (a === 'more' && smart) planTo({...smart.t}, S.here ? {...smart.from, here: true} : smart.from);
  else if (a === 'nav' && smart) window.open(walkUrl(smart.from, smart.t), '_blank', 'noopener');
}

// 「第二條路線」：去首頁、即刻重計，再講清楚結果（就算本身已經喺首頁都有反應）
async function altRoute(){
  go('near'); requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, 0)));
  const t = target();
  if (!t) { toast(L('先設定屋企或者公司，先計到第二條路線', 'Set Home or Work first to find another route'), 4500); return; }
  if (!S.here && !t.from) { toast(L('撳「定位」，就計到第二條路線', 'Tap Locate to find another route'), 4500); return; }
  if (smart) smart.picked = null;
  for (let i = 0; busy && i < 40; i++) await new Promise(r => setTimeout(r, 200));
  smartAt = 0; await draw();
  if (!smart) return;
  const bad = badLines(), o = smart.opts[smart.i];
  const all = [...bad].map(lineText).join('、');
  toast(o?.legs.some(l => bad.has(legLine(l))) ? L(`暫時搵唔到避開 ${all} 嘅路線，預多啲時間`, `No route avoids ${all} right now. Allow extra time`) : L(`呢個方案已經避開 ${all}`, `This option avoids ${all}`), 4500);
}
