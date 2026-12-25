// 港住走 · 點對點規劃：逐輪搜尋（最多搭 4 程車，即轉 3 次），再用實時到站計準時間
import {S, $, esc, destHtml, store, L, nm, dist, stopsWithin, walkMin, doorInfo, rideMin, roadF, cumTimes, avgWait, railNext, hasFreq, runningAt, railOpenAt, railNextOpen, railNight, railRuns, nightRailSig, legFare, railFare, money, stopLoc, stopName,
  hhmm, mins, now, toast, guessDep, lastDepBefore, waitAfter, sameFareZone, isMtrStation, mtrXferMin, mtrTip, isAirportBus, tilesFor, routeLabel, routeTiles, lineTiles, coName, lineName, lineColor, lrtColor, coColor, icon, FERRY, hkMidnight} from './core.js';
import {nightRailCheck, cycle, etaFor} from './eta.js';
import {isRoad, jamMin, tunnelJam, loadTraffic} from './traffic.js';
import {taxiRow, openTaxi} from './hail.js';
import {attachPicker, go, on, places, placeList, savePlaces, openSheet} from './ui.js';
import {makeMap, pin, roadPath} from './map.js';
import {startTrip} from './trip.js';
import {legExit, exitNear, exitTxt, spotTxt} from './exits.js';

const R_END = 600, R_END_WIDE = 850, R_RAIL = 1000, R_XFER = 320, MAX_RIDES = 4, MIN_OPTS = 3;
// 山頂同市區直線好近，但係上落差成 400 米，唔可以當平路行
const PEAK = {lat: 22.2710, lng: 114.1500}, onPeak = p => dist(p, PEAK) < 450;
const walkDist = (a, b) => { const d = dist(a, b); return d > 250 && onPeak(a) !== onPeak(b) ? d * 2.5 : d; };
// 起點、終點附近嘅站：巴士 600 米內；碼頭放寬到 1 公里（梅窩船碼頭離中環站 630 米）；
// 600 米內冇港鐵站先搵遠啲嗰個（大學站離中大校園 740 米），本身樓下有站就唔使行二十分鐘去第二個
const farOk = e => e.co === 'mtr' || FERRY.has(e.co);
function endStops(p, radius){
  const all = stopsWithin(p, R_RAIL).filter(x => S.IDX.has(x.id)).map(x => ({id: x.id, d: walkDist(p, stopLoc(x.id))})).sort((a, b) => a.d - b.d);
  const seen = new Set(), out = [];
  for (const x of all) {
    const es = S.IDX.get(x.id).filter(farOk);
    if (x.d <= radius || (x.d <= R_RAIL && es.some(e => !seen.has(e.co === 'mtr' ? 'mtr' : e.key)))) out.push(x);
    for (const e of es) seen.add(e.co === 'mtr' ? 'mtr' : e.key);
  }
  return out;
}
// 機場快綫只係往返機場先用：市區段（青衣、九龍、香港）另外收費，唔當普通港鐵咁搭
const AIRPORT = new Set(['AIR', 'AWE']);
const aelOk = (r, a, b) => r.route !== 'AEL' || r.co[0] !== 'mtr' || AIRPORT.has(a) || AIRPORT.has(b);
const xferCache = new Map();
// 轉車可以行去嘅站：最近 16 個，另外範圍內所有港鐵／輕鐵站一定計（巴士總站附近站多，唔好擠走鐵路站）
const isRail = id => (S.IDX.get(id) || []).some(e => e.co === 'mtr' || e.co === 'lightRail');
const xferStops = id => {
  if (!xferCache.has(id)) {
    const p = stopLoc(id), all = p ? stopsWithin(p, R_XFER).filter(x => S.IDX.has(x.id)) : [];
    xferCache.set(id, [...all.slice(0, 16), ...all.slice(16).filter(x => isRail(x.id))]);
  }
  return xferCache.get(id);
};
const rt = key => S.DB.routeList[key];
// 步行時間：入出港鐵站要多行幾分鐘（大堂、扶手電梯、出口）
const endWalk = (id, d) => walkMin(d) + (isMtrStation(id) ? 2 : 0);
const xferWalk = (a, b, d) => { const ma = isMtrStation(a), mb = isMtrStation(b); return walkMin(d) + (ma && mb ? 2 : ma || mb ? 3 : 0); };
const sigOf = legs => legs.map(l => rt(l.key).route).join('>');

/* ---------- 逐輪搜尋（RAPTOR 式） ---------- */
function raptor(O, dMap, ban, t0){
  const best = [new Map()], star = new Map();
  for (const {id, d} of O) { const t = endWalk(id, d); best[0].set(id, {t, p: {type: 'origin', w: t}}); star.set(id, t); }
  let marked = new Set(best[0].keys()), bestDest = Infinity;
  for (let k = 1; k <= MAX_RIDES && marked.size; k++) {
    const prev = best[k - 1], cur = new Map(); best[k] = cur;
    const Q = new Map();
    for (const s of marked) for (const e of S.IDX.get(s) || []) {
      if (ban && ban.has(e.key)) continue;
      if (e.seq >= rt(e.key).stops[e.co].length - 1) continue;
      const qk = e.key + '|' + e.co, q = Q.get(qk);
      if (q == null || e.seq < q) Q.set(qk, e.seq);
    }
    const newly = new Set();
    for (const [qk, s0] of Q) {
      const i0 = qk.lastIndexOf('|'), key = qk.slice(0, i0), co = qk.slice(i0 + 1), r = rt(key), st = r.stops[co], c = cumTimes(r, co), nf = roadF(co, t0);
      let board = null;
      for (let i = s0; i < st.length; i++) {
        const sid = st[i];
        if (board) {
          const ta = board.t + (c[i] - c[board.seq]) * nf;
          if (ta < Math.min(star.get(sid) ?? Infinity, bestDest) && aelOk(r, st[board.seq], sid)) {
            cur.set(sid, {t: ta, p: {type: 'ride', key, co, bstop: st[board.seq], bseq: board.seq, aseq: i}});
            star.set(sid, ta); newly.add(sid);
            if (dMap.has(sid)) bestDest = Math.min(bestDest, ta + endWalk(sid, dMap.get(sid)) + 10);
          }
        }
        const pv = prev.get(sid);
        if (pv && i < st.length - 1) { const tr = pv.t + (k > 1 ? 2 : 0), tb = tr + waitAfter(r, co, i, t0 + tr * 60000); if (!board || tb < board.t + (c[i] - c[board.seq]) * nf) board = {seq: i, t: tb}; }
      }
    }
    for (const s of [...newly]) {
      const base = cur.get(s);
      for (const y of xferStops(s)) {
        if (y.id === s) continue;
        const w = xferWalk(s, y.id, y.d), tw = base.t + w;
        if (tw < (star.get(y.id) ?? Infinity)) { cur.set(y.id, {t: tw, p: {type: 'walk', from: s, w}}); star.set(y.id, tw); newly.add(y.id); }
      }
    }
    marked = newly;
  }
  return best;
}
function rebuild(best, k, sid, dEnd){
  const legs = []; let s = sid, kk = k, walkEnd = endWalk(sid, dEnd), guard = 0;
  while (kk > 0 && guard++ < 40) {
    const lab = best[kk].get(s); if (!lab) return null;
    const p = lab.p;
    if (p.type === 'walk') { if (legs.length) legs[0].walk = (legs[0].walk || 0) + p.w; else walkEnd += p.w; s = p.from; continue; }
    if (p.type !== 'ride') return null;
    const r = rt(p.key);
    legs.unshift({key: p.key, co: p.co, board: p.bstop, bseq: p.bseq, alight: r.stops[p.co][p.aseq], aseq: p.aseq, walk: 0});
    s = p.bstop; kk--;
  }
  const o = best[0].get(s); if (!o) return null;
  return {legs, walk0: o.p.w, walkEnd};
}
const estOf = (o, t0) => { let t = o.walk0; o.legs.forEach((l, i) => { const r = rt(l.key); t += (l.walk || 0) + (i ? 2 : 0); t += waitAfter(r, l.co, l.bseq, t0 + t * 60000) + rideMin(r, l.co, l.bseq, l.aseq, t0 + t * 60000); }); return t + o.walkEnd; };

const yieldUI = () => new Promise(r => setTimeout(r, 0));
const planCache = new Map();
const ckey = (a, b, t, r) => [a.lat, a.lng, b.lat, b.lng].map(x => x.toFixed(4)).join(',') + '@' + Math.floor(t / 1800e3) + '/' + r + '/' + S.set.walk;       // 步速一改，行路時間就要重計
// 某個時間冇行嘅路線（例如凌晨嘅日間巴士、港鐵）：搜尋時唔考慮，免得叫人搭冇開嘅車
const banCache = new Map();
// 冇時間表嘅路線多數係馬場、體育館、掃墓專車：預先規劃（查唔到實時）唔好用；港鐵接駁巴士日頭照計。
// lenient：日頭完全搵唔到方案先放寬（例如馬灣只得冇時間表嘅線），會標明係估算
const minDay = t => Math.floor((t + 288e5) % 864e5 / 60000);
const noTimetable = (r, t, lenient) => {
  if (hasFreq(r) || r.co[0] === 'mtr' || r.co[0] === 'lightRail' || /^N\d/.test(r.route)) return false;
  const day = minDay(t) >= 360 && minDay(t) < 1380;
  return !(day && (lenient || r.co[0] === 'lrtfeeder'));
};
// 節日、馬場、演唱會、球賽散場先開嘅巴士（例如 PN12、872X、101R），又冇時間表：一定要見到實時班次先算有車
const EVENT_NO = /^(?:PN|PB|SP|NB|R)\d|\d[RS]$|^8(?:48|68|69|7\d|8\d|9\d)/, EVENT_AT = /馬場|體育館|體育園|博覽館|迪士尼/;
const eventOnly = r => !hasFreq(r) && /^(?:kmb|ctb|nlb)$/.test(r.co[0]) && (EVENT_NO.test(r.route) || EVENT_AT.test((r.orig?.zh || '') + (r.dest?.zh || '')));
const isFuture = t => t - now() > 45 * 60000;            // 遲過 45 分鐘：實時到站用唔到，改用時間表
const isDark = t => minDay(t) < 360 || minDay(t) >= 1380;
// 深夜「而家出發」：冇時間表嘅日間線、觀光巴士、馬場線會霸晒候選位，之後先發現冇車，結果一個方案都冇。先唔考慮，真係搵唔到先放寬
function bannedAt(t, lenient, fut){
  const b = Math.floor(t / 900e3) + (fut ? 'f' : '') + (lenient ? 'l' : '') + nightRailSig();
  if (!banCache.has(b)) {
    const out = new Set();
    for (const [key, r] of Object.entries(S.DB.routeList)) if ((fut && eventOnly(r)) || (!runningAt(r, t) && !runningAt(r, t + 1800e3)) || ((fut || (isDark(t) && !lenient)) && noTimetable(r, t, lenient))) out.add(key);
    banCache.clear(); banCache.set(b, out);
  }
  return banCache.get(b);
}
let railKeyList = null;
let tramSet = null;
const tramKeys = () => tramSet ||= Object.keys(S.DB.routeList).filter(k => rt(k).co[0] === 'tram');
const railKeys = () => railKeyList || (railKeyList = Object.entries(S.DB.routeList).filter(([, r]) => r.co[0] === 'mtr' || r.co[0] === 'lightRail').map(([k]) => k));
// 搜尋結果（未計實時）記 10 分鐘：每分鐘自動更新、揀第二班都唔使重新計一次
// fut：「幾點前到」要用到埗時間判斷，否則一個鐘後先開嘅行程會揀咗迪士尼散場專車呢類冇時間表嘅線
export async function staticPlan(from, to, onStep, t0 = now(), radius = R_END, lenient = false, fut = isFuture(t0)){
  const k = ckey(from, to, t0, radius) + (lenient ? 'l' : '') + (fut ? 'f' : '') + nightRailSig(), hit = planCache.get(k);
  if (hit && Date.now() - hit.t < 600000) return hit.res.map(o => ({...o, legs: o.legs.map(l => ({...l}))}));
  const ban = bannedAt(t0, lenient, fut);
  const O = endStops(from, radius), D = endStops(to, radius);
  const out = new Map();
  const add = o => { if (!o || !o.legs.length) return; const sg = sigOf(o.legs); o.est = estOf(o, t0); const x = out.get(sg); if (!x || o.est < x.est) out.set(sg, o); };
  if (O.length && D.length) {
    const dMap = new Map(D.map(x => [x.id, x.d]));
    // 1) 所有直達：每條路線喺最近嘅上車站上車
    const seen = new Set();
    for (const {id, d} of O) for (const e of S.IDX.get(id)) {
      const k = e.key + e.co; if (seen.has(k) || ban.has(e.key)) continue;
      const r = rt(e.key), st = r.stops[e.co];
      let bestJ = -1, bestW = Infinity;
      for (let j = e.seq + 1; j < st.length; j++) if (dMap.has(st[j]) && aelOk(r, id, st[j])) { const w = endWalk(st[j], dMap.get(st[j])) + rideMin(r, e.co, e.seq, j); if (w < bestW) { bestW = w; bestJ = j; } }
      if (bestJ < 0) continue;
      seen.add(k);
      add({legs: [{key: e.key, co: e.co, board: id, bseq: e.seq, alight: st[bestJ], aseq: bestJ, walk: 0}], walk0: endWalk(id, d), walkEnd: endWalk(st[bestJ], dMap.get(st[bestJ]))});
    }
    // 2) 轉車：逐輪搜尋，再禁用最好方案嘅頭兩程搵後備方案
    onStep?.(2); await yieldUI();
    const harvest = best => {
      const c = [];
      for (let k = 2; k < best.length; k++) for (const [sid, dd] of dMap) { const lab = best[k].get(sid); if (lab) c.push({k, sid, t: lab.t + endWalk(sid, dd), dd}); }
      c.sort((a, b) => a.t - b.t);
      const got = [];
      for (const x of c.slice(0, 30)) { const o = rebuild(best, x.k, x.sid, x.dd); if (o && o.legs.length > 1) { add(o); got.push(o); } }
      return got;
    };
    // 電車平但慢：主要搜尋唔計電車（免得佔咗中途站，令快啲嘅方案消失），兩頭附近有電車站先另外搵多次
    const trams = tramKeys(), noTram = new Set([...ban, ...trams]);
    const first = harvest(raptor(O, dMap, noTram, t0));
    const top = first.sort((a, b) => a.est - b.est)[0];
    if (top) for (const l of top.legs.slice(0, 2)) { await yieldUI(); harvest(raptor(O, dMap, new Set([...noTram, l.key]), t0)); }
    // 唔搭港鐵嘅後備方案：好多人寧願慢少少都要平啲、或者有位坐
    if (top && top.legs.some(l => l.co === 'mtr')) { await yieldUI(); harvest(raptor(O, dMap, new Set([...noTram, ...railKeys()]), t0)); }
    if ([...O.map(x => x.id), ...dMap.keys()].some(id => String(id).startsWith('TRAM'))) { await yieldUI(); harvest(raptor(O, dMap, ban, t0)); }
  }
  let res = [...out.values()].filter(o => !pointless(o, from, to));
  // 方案太少（例如目的地附近冇直達站）：擴大起點、終點嘅搜尋範圍再搵一次
  if (res.length < MIN_OPTS && radius === R_END) {
    const more = await staticPlan(from, to, null, t0, R_END_WIDE, lenient, fut);
    const sig = new Set(res.map(o => sigOf(o.legs)));
    res = res.concat(more.filter(o => !o.walkOnly && !sig.has(sigOf(o.legs))));
  }
  const d = walkDist(from, to);
  if (d < 2000 && radius === R_END) res.push({legs: [], walk0: walkMin(d), walkEnd: 0, est: walkMin(d), walkOnly: true});
  res.sort((a, b) => a.est - b.est);
  planCache.set(k, {t: Date.now(), res});
  if (planCache.size > 20) planCache.delete(planCache.keys().next().value);
  return res.map(o => ({...o, legs: o.legs.map(l => ({...l}))}));
}
// 頭程或者尾程只係坐一兩個站、行路差唔多快：呢啲「為搭而搭」嘅方案唔要
function pointless(o, from, to){
  if (o.legs.length < 2) return false;
  const first = o.legs[0], last = o.legs[o.legs.length - 1];
  const short = l => { const r = rt(l.key); return rideMin(r, l.co, l.bseq, l.aseq) < 5 && l.aseq - l.bseq <= 2; };
  if (short(last)) { const p = stopLoc(last.board); if (p && walkMin(dist(p, to)) <= (last.walk || 0) + avgWait(rt(last.key), last.co) + rideMin(rt(last.key), last.co, last.bseq, last.aseq) + o.walkEnd + 3) return true; }
  if (short(first)) { const nx = o.legs[1], p = stopLoc(nx.board); if (p && walkMin(dist(from, p)) <= o.walk0 + avgWait(rt(first.key), first.co) + rideMin(rt(first.key), first.co, first.bseq, first.aseq) + (nx.walk || 0) + 3) return true; }
  return false;
}

const HAS_ETA = new Set(['kmb', 'ctb', 'gmb', 'nlb', 'lrtfeeder']);
// 港鐵轉綫要計站內行去月台嘅時間（何文田 4 分、金鐘 4 分、美孚 5 分等）
const xferOf = (o, i) => { const l = o.legs[i]; return i > 0 && !l.walk && l.co === 'mtr' && o.legs[i - 1].co === 'mtr' ? mtrXferMin(l.board) : 0; };
// 「幾點前到」：由到達時間倒推，每程都攞最遲仲趕得切嗰班 → 最遲幾點出門
function latestStart(o, by){
  let t = by - o.walkEnd * 60000;
  for (let i = o.legs.length - 1; i >= 0; i--) {
    const l = o.legs[i], r = rt(l.key), b = t - rideMin(r, l.co, l.bseq, l.aseq, t) * 60000;
    if (l.co === 'mtr' || l.co === 'lightRail') { if (!railRuns(r, b)) return null; t = b - avgWait(r, l.co, b) * 60000; }
    else if (hasFreq(r)) { t = lastDepBefore(r, l.co, l.bseq, b); if (t == null || b - t > 2.5 * 3600e3) return null; }
    else t = b - avgWait(r, l.co, b) * 60000;
    if (i) t -= ((l.walk || 0) + xferOf(o, i)) * 60000;
  }
  return t - o.walk0 * 60000;
}
/* ---------- 今晚最遲幾點要走 ---------- */
// 今晚嗰個零時（凌晨 5 點前仲當係琴晚）
export const nightOf = () => { const m = hkMidnight(); return minDay(now()) < 300 ? m : m + 864e5; };
// 港鐵冇公開每站尾班時間：用零時做保守截止（羅湖、落馬洲更早），寧願早走都唔好累人冇車
const railCut = l => nightOf() - ([l.board, l.alight].includes('LMC') ? 180 : [l.board, l.alight].includes('LOW') ? 90 : 0) * 60000;
const isNight = l => /^NA?\d/.test(rt(l.key).route);
export function latestTonight(o){
  let lim = nightOf() + 5 * 3600e3;
  for (let i = o.legs.length - 1; i >= 0; i--) {
    const l = o.legs[i], r = rt(l.key), b = lim - rideMin(r, l.co, l.bseq, l.aseq, lim) * 60000; let t;
    if (l.co === 'mtr' || l.co === 'lightRail') t = Math.min(railCut(l), b) - avgWait(r, l.co, nightOf() - 1800e3) * 60000;
    else { t = lastDepBefore(r, l.co, l.bseq, b); if (t == null) return null; if (l.bseq) t -= 4 * 60000; }       // 中途站係估計時間，架車可能早到
    lim = t - (i ? (l.walk || 0) + xferOf(o, i) + 3 : 0) * 60000;
  }
  return o.legs.length ? lim - o.walk0 * 60000 : null;
}
// {walk: 分鐘} 或者 {t, o, night}：t = 最遲幾點走（凌晨 2 點後先收嘅當通宵車，唔算尾班），night = 之後嘅通宵車
export async function lastTonight(from, to){
  const d = walkDist(from, to); if (d < 1200) return {walk: walkMin(d)};
  await nightRailCheck();
  const N = nightOf(), T = now(), seen = new Map(), onRail = o => o.legs.some(l => l.co === 'mtr' || l.co === 'lightRail');
  for (const t of [N - 75 * 60000, N - 30 * 60000]) for (const o of await staticPlan(from, to, null, Math.max(T, t), R_END, false, true)) if (o.legs.length && !o.legs.some(isNight) && !(onRail(o) && !railOpenAt(Math.max(T, t)))) { const k = sigOf(o.legs); if (!seen.has(k)) seen.set(k, o); }
  const c = [...seen.values()].map(o => ({o, t: latestTonight(o)})).filter(x => x.t && x.t < N + 2 * 3600e3), short = Math.min(...c.map(x => x.o.est)), ok = c.filter(x => x.o.est <= short * 1.5 + 15).sort((a, b) => b.t - a.t);
  const nb = (await staticPlan(from, to, null, Math.max(T, N + 90 * 60000), R_END, false, true)).filter(o => o.legs.length && o.legs.every(l => !(l.co === 'mtr' || l.co === 'lightRail') || railNight(rt(l.key), Math.max(T, N + 90 * 60000)))).sort((a, b) => a.est - b.est)[0];
  return {t: ok[0]?.t || null, o: ok[0]?.o || null, night: nb || null};
}
// 倒推完再由頭計一次：就嚟出發就會用到實時班次，如果實時遲過時間表就早啲出門再試
async function refineBy(o, memo, by){
  let a = latestStart(o, by);
  if (a == null) { o.dead = true; return o; }
  for (let k = 0; k < 4; k++) {
    a = Math.max(now(), a);
    await refine(o, memo, a);
    if (o.dead || o.arriveT <= by || a <= now()) break;
    a -= o.arriveT - by + k * 60000;
  }
  return o;
}
// memo.quick：唔問網絡，淨係按時間表估；memo.until：等到呢個時間都未有回覆，就當攞唔到（之後會再試）
const NO_ETA = {list: [], note: '', err: true};
async function etaBy(memo, l, r){
  if (memo.quick) return NO_ETA;
  const p = etaFor(memo, l.co, r, l.board, l.bseq, l.aseq), left = memo.until ? Math.max(0, memo.until - Date.now()) : 0;
  let to; const res = memo.until ? await Promise.race([p, new Promise(f => { to = setTimeout(() => { memo.late = true; f(NO_ETA); }, left); })]) : await p;
  clearTimeout(to);
  if (res.err) memo.bad = (memo.bad || 0) + 1; else memo.good = (memo.good || 0) + 1;
  return res;
}
// 九巴、城巴：直接問落車站嘅官方到站時間，搵返同一架車（最接近預計嗰班）。已經計埋塞車，準過自己估
// 列出嚟嘅三班全部早過預計好多：我哋嗰架未出現喺名單，唔好對錯車
async function offArr(memo, l, r, boardT, est){
  if (!/^(?:kmb|ctb)$/.test(l.co) || est < 8 * 60000 || boardT - now() > 40 * 60000 || l.aseq >= r.stops[l.co].length) return null;
  const want = boardT + est, lo = want - Math.max(4 * 60000, est * .25), hi = want + Math.max(8 * 60000, est * .6);      // 塞車可以遲好多，但唔會早好多
  const all = (await etaBy(memo, {co: l.co, board: l.alight, bseq: l.aseq}, r)).list.filter(e => !e.sched), a = all.filter(e => e.t >= lo && e.t <= hi); if (!a.length) return null;
  const b = a.reduce((x, y) => Math.abs(y.t - want) < Math.abs(x.t - want) ? y : x);
  return b === all[all.length - 1] && all.length > 2 && b.t < want - 3 * 60000 ? null : b.t;
}
async function refine(o, memo, at){
  const t0 = at || now(), future = !!at && isFuture(at);
  let t = t0 + o.walk0 * 60000; o.times = []; o.unsure = false; o.dead = false; o.jam = 0; o.tun = null; o.timetable = !!future;
  for (let i = 0; i < o.legs.length; i++) {
    const l = o.legs[i], r = rt(l.key);
    l.xferMin = 0;
    if (i > 0) {
      l.xferMin = xferOf(o, i);
      t += ((l.walk || 0) + l.xferMin) * 60000;
    }
    const res = future ? {list: [], note: '', err: false} : await etaBy(memo, l, r);
    const c = res.list.find(e => e.t >= t - 30000);
    let boardT, live = false;
    const rail = l.co === 'mtr' || l.co === 'lightRail';
    if (c) { boardT = c.t; live = !c.sched; if (rail && c.t - t > 90 * 60000) o.dead = true; }
    else if (rail) {
      // 港鐵、輕鐵冇時間表：收咗車（大約 01:15–05:45）就等到頭班車；等超過 90 分鐘當冇車
      const open = railNextOpen(t, r), nx = open - t < 60000 ? railNext(res.list, t) : null;
      if (open - t > 90 * 60000) o.dead = true;
      // 通宵行車但呢個站冇車（例如羅湖、落馬洲）：唔好估
      if (!future && railNight(r, t) && !res.err && !res.list.length) o.dead = true;
      boardT = nx || Math.max(t, open) + avgWait(r, l.co, t) * 60000;
      o.unsure = true;
    } else {
      // 冇實時班次：用時間表搵下一班，等太耐（超過 2.5 小時）當冇車
      const tt = guessDep(r, l.co, l.bseq, t, future ? null : res);
      if (tt) boardT = tt;
      // 冇時間表又冇實時班次：有得查實時嘅公司話冇車，就係冇車，唔好估
      else if (!hasFreq(r) && !future && !res.err && !res.list.length && HAS_ETA.has(l.co)) { o.dead = true; boardT = t + avgWait(r, l.co, t) * 60000; }
      else if (eventOnly(r) || noTimetable(r, t, true)) { o.dead = true; boardT = t + avgWait(r, l.co, t) * 60000; }      // 深夜冇時間表又冇實時：唔好估
      else if (runningAt(r, t) && !(res.note && !res.err && !res.list.length)) boardT = t + avgWait(r, l.co, t) * 60000;
      else { o.dead = true; boardT = t + avgWait(r, l.co, t) * 60000; }
      o.unsure = true;
    }
    // 塞車：只計一個鐘內嘅車程（再遲就唔知），路段車速計入時間，隧道車龍淨係提示
    const road = !future && isRoad(l.co) && boardT - now() < 3600e3, jam = road ? jamMin(r, l.co, l.bseq, l.aseq) : 0, tn = road ? tunnelJam(r, l.co, l.bseq, l.aseq) : null;
    if (tn && (!o.tun || tn.add > o.tun.add)) o.tun = tn;
    o.jam += jam;
    const base = rideMin(r, l.co, l.bseq, l.aseq, boardT); let ride = (base + jam) * 60000; l.rq = 0;
    const off = memo?.fine && live ? await offArr(memo, l, r, boardT, ride) : null;
    if (off) { ride = off - boardT; l.rq = ride / 60000 / base; }
    o.times.push({jam, boardT, live, alightT: boardT + ride, plat: c?.plat || null});
    t = boardT + ride;
  }
  o.arriveT = t + o.walkEnd * 60000;
  // 唔會顯示早過而家嘅「過去出門時間」（例如 16:53 寫「16:52 出門」）
  o.leaveT = o.legs.length ? Math.max(t0, o.times[0].boardT - o.walk0 * 60000) : t0;
  let fare = 0, unknown = false;
  for (const g of fareGroups(o.legs)) { if (g.f == null) unknown = true; else fare += g.f; }
  o.fare = fare; o.fareUnknown = unknown;
  o.walkSum = o.walk0 - (o.door || 0) + o.walkEnd + o.legs.reduce((a, l) => a + (l.walk || 0) + (l.xferMin || 0), 0);   // 落樓等𨋢唔計做行路
  return o;
}

// 「走甩咗會點」：遲咗出門、第一班搭唔到。同一條路線等下一班，或者改搭其他仲趕得切嘅方案，邊個早到就揀邊個
// 回傳 {o, late}：late = 比原本遲幾多分鐘到；搵唔到就 null
export async function missPlan(o, opts, memo0){
  if (!o?.legs?.length || !o.times?.[0]) return null;
  const from = Math.max(now(), o.leaveT) + 120000, memo = memo0 || cycle();      // 用返啱啱問過嘅班次，唔使再上網
  const x = {...o, legs: o.legs.map(l => ({...l}))}; let best = null;
  await refine(x, memo, Math.max(from, o.times[0].boardT + 60000 - o.walk0 * 60000)).catch(() => { x.dead = true; });
  if (!x.dead && x.times[0].boardT > o.times[0].boardT + 45000) best = x;
  for (const y of opts) if (y !== o && y.legs.length && y.leaveT >= from && (!best || y.arriveT < best.arriveT)) best = y;
  return best ? {o: best, same: best === x, late: Math.round((best.arriveT - o.arriveT) / 60000)} : null;
}

// 車費分組：連續幾程港鐵只收一次，由第一個站計到最後一個站（中環↔香港、尖沙咀↔尖東行路轉綫都當同一程）；有機場快綫就唔知車費
export function fareGroups(legs){
  const out = [];
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i];
    if (l.co === 'mtr') {
      let j = i; while (j + 1 < legs.length && legs[j + 1].co === 'mtr' && sameFareZone(legs[j].alight, legs[j + 1].board)) j++;
      const a = rt(legs[i].key).stops.mtr[legs[i].bseq], b = rt(legs[j].key).stops.mtr[legs[j].aseq];
      const hasAel = legs.slice(i, j + 1).some(x => rt(x.key).route === 'AEL');
      out.push({from: i, to: j, ael: hasAel, f: hasAel ? null : railFare('mtr', a, b)}); i = j; continue;
    }
    out.push({from: i, to: i, f: legFare(rt(l.key), l.co, l.bseq, l.aseq)});
  }
  return out;
}
// 「最早到」：嚴格按到達時間排（顯示出嚟一定由早到遲）；同一分鐘到就有實時到站嘅排先。估算方案會用橙色標明
// 行路耐過 12 分鐘：唔會單憑早一兩分鐘到就排喺搭車前面
// 隧道有車龍：巴士多數有專線，當慢一半嚟排次序
const feelT = o => Math.floor(o.arriveT / 60000) + (o.tun ? Math.round(o.tun.add / 2) : 0) + (o.walkOnly ? Math.max(0, o.walk0 - 12) / 2 : 0);
const SORTS = {
  fast: (a, b) => feelT(a) - feelT(b) || (!!a.unsure - !!b.unsure) || a.legs.length - b.legs.length,
  cheap: (a, b) => (a.fareUnknown - b.fareUnknown) || (a.fare - b.fare) || a.arriveT - b.arriveT,
  walk: (a, b) => a.walkSum - b.walkSum || a.arriveT - b.arriveT,
  xfer: (a, b) => a.legs.length - b.legs.length || a.arriveT - b.arriveT
};
export async function planTrip(from, to, limit = 6, opt = {}){
  const sort = opt.sort || 'fast';
  const t0 = opt.at || now();
  const at0 = opt.arriveBy ? Math.max(now(), opt.arriveBy - 3600e3) : t0;
  const road = !opt.at && !opt.arriveBy ? loadTraffic() : null;      // 同時攞塞車情況，計完路線先等佢
  opt.road = road;
  await nightRailCheck();
  const first = await tryPlan(from, to, limit, opt, sort, at0, false);
  // 日頭淨係得冇時間表嘅路線（例如馬灣）：放寬再搵一次，會標明係估算
  return first.some(o => !o.walkOnly) || !(isFuture(opt.arriveBy || at0) || isDark(at0)) ? first : tryPlan(from, to, limit, opt, sort, at0, true);
}
async function tryPlan(from, to, limit, opt, sort, at0, lenient){
  const cands = await staticPlan(from, to, opt.onStep, at0, R_END, lenient, isFuture(opt.arriveBy || at0));
  opt.onStep?.(3);
  // 落樓 + 等𨋢：加入第一段步行（出門時間會早啲，唔會趕到氣咳）
  const di = doorInfo(from, at0), door = di.min;
  for (const c of cands) { c.door = door; c.doorWhy = di.why; c.walk0 += door; c.est = (c.est || 0) + door; }
  const pick = [], perFirst = new Map();
  for (const c of cands) {                                    // 唔好全部都係同一條頭程
    const k = c.legs[0] ? rt(c.legs[0].key).route : 'walk';
    const n = perFirst.get(k) || 0; if (n >= (c.legs[0] && (c.legs[0].co === 'mtr' || c.legs[0].co === 'lightRail') ? 5 : 2)) continue;      // 港鐵做頭程好普遍：留多幾個，免得頭兩個冇車就冇晒港鐵選擇
    perFirst.set(k, n + 1); pick.push(c);
    if (pick.length >= 24) break;
  }
  // 網絡慢：先俾一個按時間表估嘅答案，實時班次返嚟再換
  if (opt.onQuick && !opt.at && !opt.arriveBy) {
    const m = Object.assign(cycle(), {quick: true}), q = pick.filter(o => !o.walkOnly).map(o => ({...o, legs: o.legs.map(l => ({...l}))}));
    await Promise.all(q.map(o => refine(o, m)));
    const list = tidy(q.filter(o => !o.dead && !o.legs.some(l => noTimetable(rt(l.key), at0, false))), sort, opt.loose).sort(SORTS[sort] || SORTS.fast).slice(0, limit);
    if (list.length && !pick.some(o => o.walkOnly)) opt.onQuick(list);
  }
  await opt.road;
  const memo = Object.assign(cycle(), {hot: !!opt.wait, until: opt.wait ? Date.now() + opt.wait : 0});
  await Promise.all(pick.map(o => { const a = opt.arriveBy ? Math.max(now(), opt.arriveBy - o.walk0 * 60000) : opt.at || now(); return o.walkOnly ? Object.assign(o, {times: [], arriveT: a + o.walk0 * 60000, leaveT: a, fare: 0, walkSum: o.walk0 - (o.door || 0), fareUnknown: false, timetable: !!opt.at || !!opt.arriveBy}) : opt.arriveBy ? refineBy(o, memo, opt.arriveBy) : refine(o, memo, opt.at); }));
  opt.memo = memo; opt.failed = !!memo.bad && !memo.good; opt.missed = opt.failed || !!memo.late;       // 全部攞唔到；有啲等唔切
  let alive = pick.filter(o => !o.dead);
  if (opt.noAirport) {
    const nonAir = alive.filter(o => !o.legs.some(l => isAirportBus(rt(l.key))));
    if (nonAir.length) alive = nonAir;
  }
  if (opt.arriveBy) {
    alive = alive.filter(o => o.arriveT <= opt.arriveBy + 30000);
    // 準時到嘅方案入面，出門最遲嘅排先（可以喺屋企留耐啲）
    return tidy(alive, 'arrive').slice(0, limit);
  }
  // 寧願只列一兩個好方案，都唔好用又慢又貴嘅湊夠數
  const top = tidy(alive, sort, opt.loose).sort(SORTS[sort] || SORTS.fast).slice(0, limit);
  if (opt.at || opt.failed || Date.now() > (memo.until || Infinity)) return top;
  // 揀定咗先再精算：用落車站嘅官方時間對多次
  memo.fine = true; const u0 = memo.until; memo.until = Math.min(u0 || Infinity, Date.now() + 2000);      // 最多等 2 秒，等唔到就用返自己估
  await Promise.all(top.map(o => o.walkOnly || !o.legs.some(l => l.co === 'kmb' || l.co === 'ctb') ? null : refine(o, memo).catch(() => {})));
  memo.until = u0;
  return top.filter(o => !o.dead).sort(SORTS[sort] || SORTS.fast);
}
const hasMtr = o => o.legs.some(l => l.co === 'mtr'), durOf = o => o.arriveT - o.leaveT;
// a 樣樣都唔差過 b：唔遲到、唔使早啲出門、唔貴、唔使行多、唔使轉多次車 → b 冇意思
function beats(a, b, sort){
  if (a.walkOnly || b.walkOnly) return false;
  const late = b.arriveT - a.arriveT, early = a.leaveT - b.leaveT;
  // 少行成 10 分鐘，時間又差唔多：貴幾蚊、轉多一次車都值
  if (sort !== 'cheap' && a.walkSum <= b.walkSum - 10 && a.legs.length <= b.legs.length + 1 && (sort === 'arrive' ? early : late) >= -5 * 60000 && !a.fareUnknown && (b.fareUnknown || a.fare <= b.fare + 8)) return true;
  if (a.legs.length > b.legs.length) return false;
  // 快得幾分鐘但貴好多（例如搭觀光巴士、機場巴士行一小段）：每快 1 分鐘最多值 $1.5，另加 $4
  if (sort !== 'walk' && !a.fareUnknown && !b.fareUnknown && a.walkSum <= b.walkSum + 8) {
    const slower = Math.max(0, -(sort === 'arrive' ? early : late)) / 60000;
    // 電車平到咩都贏：慢 3 分鐘以上就兩個都留低，等用家自己揀
    if (slower <= 20 && !(slower >= 3 && a.legs.some(l => l.co === 'tram')) && durOf(a) <= durOf(b) + 25 * 60000 && b.fare - a.fare > 4 + 1.5 * Math.max(slower, (durOf(a) - durOf(b)) / 60000)) return true;
  }
  if (sort === 'arrive' ? early < 0 : late < 0 || durOf(a) > durOf(b) + 60000) return false;
  const gap = sort === 'arrive' ? early : late, near = sort === 'cheap' ? .05 : gap >= 8 * 60000 ? 1.5 : .05;     // 慢成 8 分鐘先平幾毫子，都唔算有用
  if (!b.fareUnknown && (a.fareUnknown || a.fare > b.fare + near)) return false;
  return a.walkSum <= b.walkSum + (sort === 'walk' ? 0 : 2);
}
// 執走重複同「明顯差啲」嘅方案
// loose：唔好篩走「差啲」嘅方案（Plan B、或者有路線出事，需要多啲後備）
function tidy(list, sort = 'fast', loose = false){
  const arr = sort === 'arrive', order = arr ? (a, b) => b.leaveT - a.leaveT || a.legs.length - b.legs.length : SORTS.fast;
  list = [...list].sort(order);
  // 同一個號碼連搭兩程（例如 57K 轉 57K）：有其他選擇就唔好咁建議
  const twice = o => o.legs.some((l, i) => i && l.co !== 'mtr' && l.co === o.legs[i - 1].co && rt(l.key).route === rt(o.legs[i - 1].key).route), once2 = list.filter(o => !twice(o));
  if (once2.length) list = once2;
  // 1) 同一組上落車站、只係路線唔同（例如 69X 轉 102 / 69X 轉 118）：合併做一個，註明「或搭」
  const groups = new Map(), out = [];
  for (const o of list) {
    if (o.walkOnly) { out.push(o); continue; }
    const n = o.legs.length;
    const key = o.legs.map((l, i) => stopName(l.board) + '>' + (i === n - 1 ? '' : stopName(l.alight))).join('|');
    const g = groups.get(key);
    const close = g && (arr ? g.leaveT - o.leaveT : o.arriveT - g.arriveT) <= 5 * 60000;
    if (g && !close && !(o.fare < g.fare)) continue;            // 同樣上落車站但慢好多又唔平：唔使再列
    if (close) {
      o.legs.forEach((l, i) => { if (l.key !== g.legs[i].key) { const lab = routeLabel(rt(l.key)); const a = g.legs[i].alt || (g.legs[i].alt = []); if (lab !== routeLabel(rt(g.legs[i].key)) && !a.includes(lab)) a.push(lab); } });
      continue;
    }
    if (!g) groups.set(key, o);
    out.push(o);
  }
  // 2) 比最快方案遲好多先到（多過 35 分鐘或者成程時間嘅 60%）：唔要
  if (!out.length) return out;
  if (arr) {
    // 「幾點前到」：比出門最遲嗰個早太多（多過 40 分鐘或者成程時間）嘅唔要
    const top = out[0], max = Math.max(40 * 60000, durOf(top));
    const near = out.filter(o => top.leaveT - o.leaveT <= max);
    return near.filter((b, i) => !near.some((a, j) => a !== b && ((beats(a, b, sort) && (j < i || !beats(b, a, sort)))
      || (a.legs.length < b.legs.length && !a.walkOnly && a.leaveT >= b.leaveT - 2 * 60000 && a.walkSum <= b.walkSum + 6 && (b.fareUnknown || a.fareUnknown || a.fare <= b.fare + 4)))));
  }
  const best = Math.min(...out.map(o => o.arriveT)), t0 = Math.min(...out.map(o => o.leaveT));
  // 「最平」「少行路」容許慢好多（呢啲用家就係肯慢啲換平啲／少行啲）；「最早到」「少轉車」先執走慢太多嘅
  const slack = sort === 'cheap' || sort === 'walk' ? Math.max(90 * 60000, (best - t0)) : Math.max(35 * 60000, (best - t0) * 0.6);
  const ok = out.filter(o => o.arriveT - best <= slack);
  // 3) 有另一個方案轉少啲車、行多唔夠 6 分鐘（「少行路」就唔可以行多）、遲唔夠 2 分鐘到：呢個方案冇意思
  const walkTol = sort === 'walk' ? 0 : 6;
  const few = ok.filter(b => !ok.some(a => a !== b && a.legs.length < b.legs.length && !a.walkOnly
    && a.arriveT <= b.arriveT + 2 * 60000 && a.leaveT >= b.leaveT - 5 * 60000 && a.walkSum <= b.walkSum + walkTol && (b.fareUnknown || a.fareUnknown || a.fare <= b.fare + (sort === 'cheap' ? 0 : 4))));
  if (loose) return few;
  const res = few.filter((b, i) => !few.some((a, j) => a !== b && beats(a, b, sort) && (j < i || !beats(b, a, sort))));
  // 全部都要搭港鐵：留返一個最快嘅純巴士方案做後備（最多轉一次、唔好貴成倍）
  if (res.length && res.every(o => o.walkOnly || hasMtr(o))) {
    const cap = Math.max(...res.map(o => o.fareUnknown ? Infinity : o.fare)) * 2;
    const bus = few.find(o => !o.walkOnly && !hasMtr(o) && o.legs.length < 3 && o.fare <= cap);
    if (bus) res.push(bus);
  }
  return res;
}
// b0：畫面顯示緊嗰班車，倒數要跟返同一班，唔好一撳就跳去下一班
export const toTrip = (o, from, to) => ({from, to, b0: o.times?.[0]?.live ? o.times[0].boardT : null, e0: o.times?.[0] && !o.times[0].live ? o.times[0].boardT : null, walk0: o.walk0, door: o.door || 0, walkEnd: o.walkEnd, legs: o.legs.map(l => ({key: l.key, co: l.co, board: l.board, bseq: l.bseq, alight: l.alight, aseq: l.aseq, walk: l.walk || 0, xferMin: l.xferMin || 0, rq: l.rq || 0}))});

/* ---------- 規劃頁 ---------- */
// mode：now = 而家出發、later = 揀出發時間、arrive = 幾點前要到
let bgRefresh = false, from = null, to = null, results = null, token = 0, open = 0, at = null, mode = 'now', sort = store.get('planSort', 'fast'), noAir = store.get('planNoAir', false), lastRun = 0, failed = false, paintCtlRef = () => {};
const savePlanState = () => { try { sessionStorage.setItem('hkgo:planState', JSON.stringify({mode, at})); } catch {} };
// 「你嘅位置」只限 GPS；手動揀咗地點（例如「旺角」）就顯示嗰個地點名，唔好令人以為用緊 GPS
const hereLabel = () => S.here?.mode === 'manual' && S.here.label ? S.here.label : L('你嘅位置', 'Your location');
// 地點名：記低中英文，轉語言都顯示啱嘅名
const labelOf = p => !p ? '' : p.here ? hereLabel() : p.name ? nm(p.name) || p.label : p.label;
const saveFT = () => store.set('planFT', {from, to, t: Date.now()});
const SORT_UI = [['fast', '最早到', 'Earliest arrival', '最早到', 'Earliest'], ['cheap', '最平', 'Cheapest', '最平', 'Cheap'], ['walk', '最少步行', 'Least walking', '少行路', 'Walk'], ['xfer', '最少轉車', 'Fewest changes', '少轉車', 'Direct']];
export const localDT = t => { const d = new Date(t + 288e5); return d.toISOString().slice(0, 16); };
export const fromLocalDT = v => Date.parse(v + ':00+08:00');
// 人睇嘅日期時間：「今晚 22:30」「聽朝 08:00」「11月28日（六）09:15」
const dayN = t => Math.floor((t + 288e5) / 864e5);
export function friendlyDT(t){
  const d = dayN(t) - dayN(now()), h = new Date(t + 288e5).getUTCHours(), tm = hhmm(t);
  if (S.set.lang === 'en') return (d === 0 ? 'today ' : d === 1 ? 'tomorrow ' : new Date(t + 288e5).toLocaleDateString('en-GB', {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'}) + ' ') + tm;
  const part = h < 5 ? '凌晨' : h < 12 ? '朝' : h < 18 ? '' : '晚';
  if (d === 0) return (h < 5 ? '今日凌晨 ' : h < 12 ? '今朝 ' : h < 18 ? '今日 ' : '今晚 ') + tm;
  if (d === 1) return (h < 5 ? '聽日凌晨 ' : h < 12 ? '聽朝 ' : h < 18 ? '聽日 ' : '聽晚 ') + tm;
  const x = new Date(t + 288e5);
  return `${x.getUTCMonth() + 1}月${x.getUTCDate()}日（${'日一二三四五六'[x.getUTCDay()]}）${part ? part + ' ' : ''}${tm}`;
}
const toPoint = (p, here) => ({lat: p.lat, lng: p.lng, label: p.label, name: p.name || null, kind: p.kind || null, noDoor: p.mode === 'gps' ? false : !!p.noDoor, ...(here ? {here: true, label: hereLabel(), mode: p.mode || null, acc: p.acc || null} : {})});
export function initPlan(){
  try {
    const st = JSON.parse(sessionStorage.getItem('hkgo:planState') || 'null');
    if (st && ['now', 'later', 'arrive'].includes(st.mode)) { mode = st.mode; at = st.at || null; }
  } catch {}
  const v = $('v-plan');
  v.innerHTML = `<div class="wrap"><div class="plan-form blank" id="pForm">
    <button class="pf-sum" id="pSum" type="button" aria-expanded="false"></button>
    <h1 class="vh">${L('去邊度？', 'Where to?')}</h1>
    <div class="od">
      <div class="od-f"><span class="od-dot o" aria-hidden="true"></span><div class="search"><input id="pFrom" type="search" autocomplete="off" placeholder="${L('起點', 'From')}" aria-label="${L('起點', 'From')}"><div class="results" id="pFromR"></div></div></div>
      <div class="od-f"><span class="od-dot d" aria-hidden="true"></span><div class="search"><input id="pTo" type="search" autocomplete="off" placeholder="${L('目的地：地方、大廈或者車站', 'To: place, building or stop')}" aria-label="${L('目的地', 'To')}"><div class="results" id="pToR"></div></div></div>
      <button class="icon-btn swap" id="pSwap" type="button" aria-label="${L('對調起點同目的地', 'Swap start and destination')}">${icon.swap}</button>
    </div>
    <div class="pctl">
      <div class="seg" id="pWhen" role="group" aria-label="${L('出發時間', 'Departure time')}"><button type="button" data-w="now">${L('而家出發', 'Leave now')}</button><button type="button" data-w="later">${L('幾點出發', 'Leave at')}</button><button type="button" data-w="arrive">${L('幾點前到', 'Arrive by')}</button></div>
      <input type="datetime-local" id="pAt" aria-label="${L('日期同時間', 'Date and time')}" hidden>
    </div>
    <div class="seg full" id="pSort" role="group" aria-label="${L('排序', 'Sort')}">${SORT_UI.map(([k, zh, en, sz, se]) => `<button type="button" data-s="${k}" aria-label="${L(zh, en)}">${L(sz, se)}</button>`).join('')}</div>
    <div class="p-opts">
      <details class="pinfo"><summary>${L('最多轉 3 次車 · 點計？', 'Up to 3 changes · how it works')}</summary><p>${L('包括巴士、小巴、港鐵、輕鐵、電車同渡輪。「而家出發」用實時到站計，每分鐘自動更新；巴士、小巴會按主要道路而家嘅車速加塞車時間，隧道有車龍會另外提你（按私家車計，巴士通常快啲）；電車冇實時數據，按時間表估。「幾點出發」「幾點前到」按時間表估。港鐵、輕鐵大約凌晨 1 點至 6 點冇車，嗰段時間會改搵通宵巴士。車費按「設定」嘅八達通類別（成人／學生／長者）計算，未計轉乘優惠；機場快綫冇開放票價，所以唔會顯示車費。長洲同大澳船程按普通船計。', 'Covers bus, minibus, MTR, Light Rail, trams and ferries. Leave now uses live arrivals and refreshes every minute; bus and minibus rides include current delays on main roads, and tunnel queues are flagged separately (measured for cars, buses are usually quicker); trams have no live data, so times are timetable estimates. Leave at / Arrive by use timetables. MTR and Light Rail stop roughly 1am–6am, so overnight buses are used then. Fares follow your Settings fare type (Adult / Student / JoyYou), before interchange discounts. Airport Express fares are not in the open data. Cheung Chau and Tai O sailings assume ordinary ferries.')}</p></details>
      <button class="chip sm" id="pNoAir" type="button" aria-pressed="${noAir}">${L('避開機場線', 'No airport bus')}</button>
    </div>
    </div><div id="pRes"></div></div>`;
  const fi = $('pFrom'), ti = $('pTo');
  $('pSum').onclick = () => fold(false);
  const setFrom = p => { from = toPoint(p, p.kind === 'here'); fi.value = labelOf(from); saveFT(); run(false, false, true); };
  const setTo = p => { to = toPoint(p, p.kind === 'here'); ti.value = labelOf(to); saveFT(); run(false, false, true); };
  // current：用家打咗字但冇揀建議就離開，格入面會還原返而家用緊嘅地點，唔會「顯示 A、計緊 B」
  attachPicker(fi, $('pFromR'), setFrom, {places: true, saved: true, here: true, keep: true, current: () => labelOf(from)});
  attachPicker(ti, $('pToR'), setTo, {places: true, saved: true, here: true, keep: true, current: () => labelOf(to)});
  $('pSwap').onclick = () => { [from, to] = [to, from]; fi.value = labelOf(from); ti.value = labelOf(to); saveFT(); run(); };
  $('pRes').addEventListener('click', onRes);
  const paintCtl = () => {
    for (const b of $('pWhen').children) b.setAttribute('aria-pressed', String(b.dataset.w === mode));
    $('pAt').hidden = mode === 'now'; if (mode !== 'now' && at) { $('pAt').value = localDT(at); $('pAt').min = localDT(now()); }
    for (const b of $('pSort').children) b.setAttribute('aria-pressed', String(b.dataset.s === sort));
    $('pSort').hidden = mode === 'arrive';                     // 「幾點前到」固定按出門最遲排
  };
  $('pWhen').onclick = e => {
    const b = e.target.closest('[data-w]'); if (!b) return;
    mode = b.dataset.w;
    at = mode === 'now' ? null : (at || Math.ceil((now() + 3600e3) / 900e3) * 900e3);
    savePlanState(); paintCtl(); run(false, false, mode === 'now');
  };
  $('pAt').onchange = e => {
    const v = fromLocalDT(e.target.value); if (isNaN(v)) return;
    // 唔准揀已經過咗嘅時間：自動改返「而家出發」
    if (v < now() - 60000) { at = null; mode = 'now'; savePlanState(); paintCtl(); toast(L('嗰個時間已經過咗，已改為而家出發', 'That time has passed. Switched to Leave now')); run(); return; }
    at = v; savePlanState(); run();
  };
  // 揀完時間離開個格先收起：iPhone 轉緊時間轆嗰陣會不停觸發 change，唔可以即刻收
  $('pAt').addEventListener('blur', () => setTimeout(() => { if (mode !== 'now' && results?.length && !$('pForm').contains(document.activeElement)) fold(true); }, 350));
  $('pNoAir').onclick = () => { noAir = !noAir; store.set('planNoAir', noAir); $('pNoAir').setAttribute('aria-pressed', String(noAir)); run(); };
  paintCtlRef = paintCtl;
  // 轉排序要重新搜尋：唔同排序要搵嘅方案唔同（例如最平嘅巴士方案）
  $('pSort').onclick = e => { const b = e.target.closest('[data-s]'); if (!b || b.dataset.s === sort) return; sort = b.dataset.s; store.set('planSort', sort); paintCtl(); run(); };
  paintCtl();
  // 起點終點只記 30 分鐘；之後再開就由「你嘅位置」開始，唔會用咗舊起點
  const saved = store.get('planFT', null);
  if (saved && Date.now() - (saved.t || 0) < 1800e3) { from = saved.from; to = saved.to; }
  // 「你嘅位置」（起點或者目的地）跟住 GPS 更新
  on('here', p => {
    if (!from || from.here) { from = toPoint(p, true); fi.value = labelOf(from); }
    if (to?.here) { to = toPoint(p, true); ti.value = labelOf(to); }
    if (!to) drawEmpty();                           // 攞到位置之後收起「未有起點」提示
    else if (!results && from && !$('v-plan').hidden && !$('pRes').querySelector('.loading')) run();   // 計緊就唔好重新開始（GPS 幾秒更新一次）   // 揀咗目的地先有位置：位置一到就自動計，唔會停喺「揀起點」
  });
  if ((!from || from.here) && S.here) from = toPoint(S.here, true);
  fi.value = labelOf(from); ti.value = labelOf(to);
  // 重新開 app／轉語言：記得起點終點就即刻計，唔會淨係得兩個格、下面一片空白
  if (from && to) setTimeout(() => run(false, true, true), 0);
  else if (!to) drawEmpty();
  on('places', () => { if (!to) drawEmpty(); });
  on('fareType', () => { if (from && to) run(); });
  // 「而家出發」嘅結果每分鐘用最新實時到站重新計；過咗出門時間嘅方案會自動換走
  setInterval(() => { if (!$('v-plan').hidden && results && !document.hidden) { if (mode === 'now' && Date.now() - lastRun > 60000) run(true); else drawRes(); } }, 20000);
}
// arriveBy：約人模式帶埋「幾點前到」過嚟
export function planTo(dest, origin, arriveBy){
  go('plan');
  // 冇講明時間就由「而家出發」開始，唔會用咗上次行程嘅「幾點前到」
  mode = arriveBy ? 'arrive' : 'now'; at = arriveBy || null; savePlanState(); paintCtlRef();
  // 起點係「你嘅位置」就跟住 GPS 行，唔會停留喺上次撳嗰陣嘅位置
  if (origin) from = origin.here && S.here ? toPoint(S.here, true) : origin;
  else if ((!from || from.here) && S.here) from = toPoint(S.here, true);
  to = dest; saveFT();
  $('pFrom').value = labelOf(from); $('pTo').value = labelOf(to);
  run(false, false, true);
}
const STEPS = [['搵附近車站', 'Nearby stops'], ['計轉車路線', 'Connections'], ['攞實時到站', 'Live arrivals']];
function progressUI(n){
  const el = $('pProg'); if (!el) return;
  el.innerHTML = STEPS.map(([zh, en], i) => `<li class="${i + 1 < n ? 'done' : i + 1 === n ? 'now' : ''}"><span>${i + 1 < n ? '✓' : i + 1}</span>${L(zh, en)}</li>`).join('');
}
const taxiHtml = () => { const t = taxiRow(from, to); return t ? `<section class="card taxi-c">${t}</section>` : ''; };
const setRes = html => { const el = $('pRes'); el._html = html; el.innerHTML = html; };
// 計完就收起表格，騰位比較方案；撳一下就攤返開。電腦版左右並排，唔使收
const WIDE = matchMedia('(min-width:1000px)');
function fold(on){
  const f = $('pForm'); if (!f) return;
  f.classList.toggle('blank', !to);                 // 未揀目的地：淨係問「去邊度？」，時間同排序之後先出
  f.classList.toggle('folded', !!on); $('pSum').setAttribute('aria-expanded', String(!on));
  if (!on) return;
  const when = mode === 'now' ? L('而家出發', 'Leave now') : mode === 'later' ? L(`${friendlyDT(at)} 出發`, `Leave ${friendlyDT(at)}`) : L(`${friendlyDT(at)} 前到`, `Arrive by ${friendlyDT(at)}`);
  $('pSum').innerHTML = `<span><b>${esc(labelOf(from))} <i aria-hidden="true">→</i> ${esc(labelOf(to))}</b><small>${when}</small></span><em>${L('改', 'Edit')}</em>`;
}
let draft = false;                                         // 而家見到嘅係時間表估算，實時班次仲未返
async function run(silent, auto, close){
  if (!to) { fold(false); drawEmpty(); return; }
  if (!from) { fold(false); results = null; setRes(`<div class="hero"><h1>${L('揀起點', 'Pick a start')}</h1><p>${L('喺上面揀起點，或者喺首頁撳「定位」。', 'Choose a start above, or tap Locate on the Today tab.')}</p></div>`); return; }
  // 揀咗嘅時間已經過咗（例如頁面開咗好耐）：改返而家出發
  if (at && at < now() - 60000) { at = null; mode = 'now'; paintCtlRef(); if (!silent) toast(L('揀咗嘅時間已經過咗，改為而家出發', 'Chosen time has passed. Showing Leave now')); }
  const my = ++token; lastRun = Date.now();
  // 起點同目的地喺同一個位置：唔使搭車
  if (dist(from, to) < 150) {
    results = null; fold(false);
    setRes(`<div class="hero"><h1>${L('你已經喺目的地附近', 'You’re already there')}</h1><p>${L('起點同目的地相距唔夠 150 米，行過去就得。想搵其他地方可以改目的地。', 'Start and destination are under 150 m apart. Just walk. Change the destination to plan another trip.')}</p></div>`);
    return;
  }
  if (!silent) {
    // 清走舊結果：計緊新路線嗰陣，每 20 秒嘅自動更新唔可以將舊方案（用新模式嘅字眼）畫返出嚟，用家亦唔會撳中舊方案開倒數
    open = -1; results = null;
    setRes(`<div class="loading big"><ol class="psteps" id="pProg"></ol></div>`);
    progressUI(1);
    await new Promise(r => setTimeout(r, 30));               // 等畫面先顯示「計緊」
  }
  let res = [], err = false, qT = 0;
  const opt = {sort, noAirport: noAir, onStep: n => { if (my === token && !silent) progressUI(n); }};
  // 網絡慢：等咗兩秒都未有實時班次，就先俾用家睇住時間表估算
  if (!silent && mode === 'now') opt.onQuick = l => { qT = setTimeout(() => { if (my !== token) return; results = l; draft = true; failed = false; open = WIDE.matches || l.length === 1 ? 0 : -1; if (close) { fold(true); if (!auto && !$('v-plan').hidden) scrollTo(0, 0); } drawRes(); }, 2000); };
  if (mode === 'arrive') opt.arriveBy = at; else if (mode === 'later') opt.at = at;
  try { res = await planTrip(from, to, 6, opt); } catch (e) { console.error(e); err = true; }
  clearTimeout(qT);
  if (my !== token) return;                                  // 用家已經改咗起點／目的地，舊結果唔要
  const was = draft; draft = false;
  // 網絡斷咗：自動更新失敗就保留舊結果；用家主動搜尋就講清楚係網絡問題
  if (err || (!res.length && !navigator.onLine)) { if (silent && results) return; failed = true; results = []; fold(false); drawRes(); return; }
  failed = false;
  if ((silent || was) && results && results[open]) { const sig = legsSig(results[open]); const k = res.findIndex(o => legsSig(o) === sig); open = k < 0 && was && res.length && (WIDE.matches || res.length === 1) ? 0 : k; }
  results = res;
  if (!silent && !(was && res.length)) { open = WIDE.matches || res.length === 1 ? 0 : -1; if (!res.length) fold(false); else if (close) { fold(true); if (!auto && !$('v-plan').hidden) scrollTo(0, 0); } }
  if (!silent && !auto) { countDest(to); rememberDest(to); }              // 自動重算（重開 app）唔計入「常去」次數
  drawRes();
}
const legsSig = o => o.legs.map(l => l.key + l.board).join('>');

/* ---------- 未揀目的地：一撳就計（屋企、公司、常用地點、最近去過） ---------- */
let quick = [];
const recent = () => {
  const raw = store.get('planRecent', []);
  return Array.isArray(raw) ? raw.filter(x => x && typeof x === 'object' && isFinite(+x.lat) && isFinite(+x.lng)) : [];
};
function rememberDest(p){
  if (!p || p.here || isSavedPlace(p)) return;      // 屋企、公司本身已經有掣，唔使再記
  const r = recent().filter(x => dist(x, p) > 150);
  r.unshift({lat: p.lat, lng: p.lng, label: labelOf(p), name: p.name || null, kind: p.kind || null, noDoor: !!p.noDoor});
  store.set('planRecent', r.slice(0, 6));
}
function drawEmpty(){
  results = null; fold(false);
  const fav = [];
  for (const [k, n, p] of placeList()) fav.push({ic: k === 'home' ? icon.home : k === 'work' ? icon.work : icon.place, t: n, p: {...p}});
  const rec = recent().filter(r => !fav.some(f => dist(f.p, r) < 150)).slice(0, 5).map(r => ({ic: '', t: r.label, p: r, rec: true}));
  quick = [...fav, ...rec];
  const btn = (q, i) => `<button class="qk${q.rec ? ' rec' : ''}" type="button" data-q="${i}">${q.rec ? icon.clock : q.ic}<span class="qk-t"><b>${esc(q.t)}</b>${q.rec || q.t === q.p.label ? '' : `<small>${esc(q.p.label || '')}</small>`}</span></button>`;
  setRes(`${!from ? `<p class="hint">${L('未有起點：喺上面揀，或者喺首頁撳「定位」。', 'No start yet. Pick one above or tap Locate on Today.')}</p>` : ''}
    <h2 class="sec">${L('常去地點', 'Your places')}</h2>
    ${fav.length ? `<div class="qk-grid">${fav.map((q, i) => btn(q, i)).join('')}</div>` : `<button class="btn-d big" type="button" data-setplaces>${icon.star(false)}<span>${L('設定屋企同公司／學校', 'Set Home and Work or School')}</span></button><p class="hint">${L('設定咗之後，呢度一撳就計到點去。', 'Then they are one tap away here.')}</p>`}
    ${rec.length ? `<h2 class="sec">${L('最近去過', 'Recent')}<button class="btn-d sm sec-x" type="button" data-clearrec>${L('清除', 'Clear')}</button></h2><div class="qk-list">${rec.map((q, k) => btn(q, fav.length + k)).join('')}</div>` : ''}`);
}

/* ---------- 常去地點建議：查咗同一個目的地 3 次，問用家使唔使設做常用地點 ---------- */
const dkey = p => p.lat.toFixed(3) + ',' + p.lng.toFixed(3);
const isSavedPlace = p => [places.home, places.work, ...(places.custom || [])].some(x => x && dist(x, p) < 250);
let lastCounted = '';
function countDest(p){
  if (!p || p.here || isSavedPlace(p)) return;
  const c = store.get('destCount', {}), k = dkey(p);
  if (k === lastCounted) return;                    // 轉排序、轉時間唔算多查一次
  lastCounted = k;
  c[k] = (c[k] || 0) + 1; store.set('destCount', c);
}
function suggestHtml(){
  if (!to || to.here || isSavedPlace(to)) return '';
  const k = dkey(to), c = store.get('destCount', {}), no = store.get('destNo', []);
  if ((c[k] || 0) < 3 || no.includes(k)) return '';
  return `<div class="notice sugg"><p>${L(`你已經查過 ${c[k]} 次去「${esc(labelOf(to))}」，設做常用地點？之後一撳就計到。`, `You’ve planned to “${esc(labelOf(to))}” ${c[k]} times. Save it for one-tap planning?`)}</p>
    <div>${!places.home ? `<button class="btn-d sm" data-save="home" type="button">${L('設為屋企', 'Home')}</button>` : ''}${!places.work ? `<button class="btn-d sm" data-save="work" type="button">${L('設為公司／學校', 'Work or School')}</button>` : ''}<button class="btn-d sm" data-save="custom" type="button">${L('加做常用地點', 'Add to places')}</button><button class="btn-d sm" data-save="no" type="button">${L('唔使', 'No thanks')}</button></div></div>`;
}

export const tunTxt = o => L(`${o.tun.name}有車龍，或者遲 ${o.tun.add} 分鐘`, `Queue at ${o.tun.name}, up to ${o.tun.add} min late`);
// 巴士轉乘優惠：巴士公司嘅網站條款唔准轉載，所以唔估減幾多，淨係標明同連去官方查詢（運輸署都係咁做）
const FRAN = new Set(['kmb', 'ctb', 'nlb']);
const BBI = {kmb: ['九巴／龍運', 'KMB / LWB', 'https://www.kmb.hk/interchange_bbi.html'], ctb: ['城巴', 'Citybus', 'https://www.citybus.com.hk/concession/tc/route'], nlb: ['嶼巴', 'NLB', 'https://www.newlantaobus.com/']};
const bbiCos = o => { const out = new Set(); o.legs.forEach((l, i) => { const p = o.legs[i - 1]; if (p && FRAN.has(l.co) && FRAN.has(p.co)) { out.add(p.co); out.add(l.co); } }); return [...out]; };
export const bbi = o => bbiCos(o).length > 0;
const bbiLinks = o => bbi(o) ? `<p class="hint">${L('呢程可能有巴士轉乘優惠，實際車費或者平啲：', 'This trip may qualify for a bus transfer discount: ')}${bbiCos(o).map(c => `<a href="${BBI[c][2]}" target="_blank" rel="noopener">${L('查' + BBI[c][0] + '優惠', 'Check ' + BBI[c][1])}</a>`).join(L('、', ', '))}</p>` : '';
// 方案卡用嘅精簡版：只列搭乜車，箭嘴跟住後面嗰程，唔會孤零零跌落下一行
function rideChips(o){
  if (o.walkOnly) return `<span class="lc walk">${icon.walk}${L('行路去', 'Walk')}</span>`;
  return o.legs.map((l, i) => `<span class="lc nb">${i ? '<span class="lc-sep" aria-hidden="true">›</span>' : ''}${tilesFor(rt(l.key))}${l.alt?.length ? `<span class="lc-alt">/${esc(l.alt.slice(0, 2).join('/'))}${l.alt.length > 2 ? '…' : ''}</span>` : ''}</span>`).join('');
}
export function legChips(o){
  const dr = o.door ? `<span class="lc walk door" title="${esc(o.doorWhy || '')}" aria-label="${esc(L(`落樓等𨋢 ${o.door} 分鐘`, `${o.door} min lift/stairs`) + (o.doorWhy ? '（' + o.doorWhy + '）' : ''))}"><b>${L('落樓', 'Lift')}</b>${o.door}′</span>` : '';
  if (o.walkOnly) return `${dr}<span class="lc walk">${icon.walk}${o.walk0 - (o.door || 0)}′</span>`;
  const parts = [`${dr}<span class="lc walk" aria-label="${esc(L(`行 ${o.walk0 - (o.door || 0)} 分鐘`, `walk ${o.walk0 - (o.door || 0)} min`))}">${icon.walk}${o.walk0 - (o.door || 0)}′</span>`];
  o.legs.forEach((l, i) => {
    const r = rt(l.key);
    if (i > 0 && l.walk) parts.push(`<span class="lc walk">${icon.walk}${l.walk}′</span>`);
    parts.push(`<span class="lc">${tilesFor(r)}${l.alt?.length ? `<span class="lc-alt">/${esc(l.alt.slice(0, 2).join('/'))}${l.alt.length > 2 ? '…' : ''}</span>` : ''}</span>`);
  });
  if (o.walkEnd) parts.push(`<span class="lc walk">${icon.walk}${o.walkEnd}′</span>`);
  return parts.join('<span class="lc-sep" aria-hidden="true">›</span>');
}
export function steps(o){
  const why = o.doorWhy ? `<small class="why">（${esc(o.doorWhy)}）</small>` : '';
  const dTxt = o.door ? L(`落樓等𨋢 ${o.door} 分鐘${why}，再`, `${o.door} min down & lift${why}, then `) : '';
  if (o.walkOnly) return `<li><b>${hhmm(o.leaveT)}</b> ${L(`出門，${dTxt}直接行過去，約 ${o.walk0 - (o.door || 0)} 分鐘`, `Leave, ${dTxt}walk there, about ${o.walk0 - (o.door || 0)} min`)}</li>`;
  const out = [], fg = new Map();
  for (const g of fareGroups(o.legs)) for (let k = g.from; k <= g.to; k++) fg.set(k, k === g.from ? (g.f != null ? ' · ' + money(g.f) + (g.to > g.from ? L('（港鐵全程）', ' (whole MTR trip)') : '') : g.ael ? ' · ' + L('包含機場快綫，車費未知', 'includes Airport Express, fare unknown') : '') : g.ael ? '' : ' · ' + L('港鐵轉綫，唔使再俾錢', 'MTR change, no extra fare'));
  o.legs.forEach((l, i) => {
    const r = rt(l.key), tm = o.times[i], nStops = l.aseq - l.bseq, ride = Math.max(1, Math.round((tm.alightT - tm.boardT) / 60000));
    const name = routeLabel(r);
    const plat = tm.plat ? ' · ' + L(`${esc(tm.plat)} 號月台`, `Platform ${esc(tm.plat)}`) : '';
    const w0 = o.walk0 - (o.door || 0);
    if (i === 0) {
      const en0 = l.co === 'mtr' ? exitNear(l.board, from, from.here) : null;
      const sameSta = l.co === 'mtr' && from && stopLoc(l.board) && dist(from, stopLoc(l.board)) < 120;
      const goTxt = sameSta
        ? L(`入閘／行去 ${esc(stopName(l.board))} 月台（約 ${w0} 分鐘）`, `Enter station & walk to ${esc(stopName(l.board))} platform (~${w0} min)`)
        : L(`出門，${dTxt}行 ${w0} 分鐘去 ${esc(stopName(l.board))}`, `Leave, ${dTxt}walk ${w0} min to ${esc(stopName(l.board))}`) + (en0 ? L(`，由 <strong class="exit">${esc(exitTxt(en0))}</strong>入`, `, enter by <strong class="exit">${esc(exitTxt(en0))}</strong>`) : '');
      out.push(`<li><b>${hhmm(o.leaveT)}</b> ${goTxt}</li>`);
    } else {
      const tip = l.co === 'mtr' ? mtrTip(l.board) : '';
      const xTxt = l.walk
        ? L(`行 ${l.walk} 分鐘去 ${esc(stopName(l.board))} 轉車`, `Walk ${l.walk} min to ${esc(stopName(l.board))}`)
        : l.xferMin
          ? L(`喺 ${esc(stopName(l.board))} 站內轉綫（步行約 ${l.xferMin} 分鐘）`, `Change lines at ${esc(stopName(l.board))} (~${l.xferMin} min walk)`)
          : L(`喺 ${esc(stopName(l.board))} 轉車`, `Change at ${esc(stopName(l.board))}`);
      out.push(`<li><b>${hhmm(o.times[i - 1].alightT)}</b> ${xTxt}${tip ? `<small class="mtr-tip">${L('貼士：', 'Tip: ')}${esc(tip)}</small>` : ''}</li>`);
    }
    out.push(`<li class="ride"><b class="${tm.live ? 'live' : ''}">${hhmm(tm.boardT)}</b> ${L(`搭 ${esc(name)} 往 ${destHtml(nm(r.dest))}`, `Take ${esc(name)} towards ${destHtml(nm(r.dest))}`)}<small>${coName(l.co)}${plat} · ${L(`坐 ${nStops} 個站，約 ${ride} 分鐘${tm.jam ? `，塞車多咗 ${tm.jam} 分鐘` : ''}`, `${nStops} stop${nStops === 1 ? '' : 's'}, ~${ride} min${tm.jam ? `, ${tm.jam} min slower in traffic` : ''}`)}${fg.get(i) || ''}${tm.live ? '' : ' · <span class="est">' + (l.co === 'mtr' || l.co === 'lightRail' ? L('暫時冇實時班次，按平均班距估算', 'no live times yet. Estimated from usual frequency') : L('時間表估算，可能有變', 'timetable estimate, may change')) + '</span>'}${l.alt?.length ? '<br>' + L(`${esc(l.alt.join('、'))} 都得，邊班先到搭邊班`, `${esc(l.alt.join(', '))} also work. Take whichever comes first`) : ''}</small></li>`);
    const ex = legExit(o.legs, i, to), sp = spotTxt(o.legs, i, to);
    out.push(`<li><b>${hhmm(tm.alightT)}</b> ${L(`喺 ${esc(stopName(l.alight))} 落車`, `Get off at ${esc(stopName(l.alight))}`)}${ex ? L(`，行 <strong class="exit">${esc(exitTxt(ex))}</strong>`, `, take <strong class="exit">${esc(exitTxt(ex))}</strong>`) : ''}${sp ? `<small class="mtr-tip">${esc(sp)}</small>` : ''}</li>`);
  });
  const lastLeg = o.legs[o.legs.length - 1];
  const endSameSta = lastLeg?.co === 'mtr' && to && stopLoc(lastLeg.alight) && dist(to, stopLoc(lastLeg.alight)) < 120;
  const endTxt = !o.walkEnd ? L('到達', 'Arrive') : endSameSta ? L(`出閘（約 ${o.walkEnd} 分鐘）`, `Exit station (~${o.walkEnd} min)`) : L(`行 ${o.walkEnd} 分鐘到目的地`, `Walk ${o.walkEnd} min to destination`);
  out.push(`<li class="end"><b>${hhmm(o.arriveT)}</b> ${endTxt}</li>`);
  return out.join('');
}
// 搵唔到路線嘅原因：app 冇資料、附近冇站，定係嗰個時間冇車
const NO_DATA = [{lat: 22.2985, lng: 114.0160, r: 2300, zh: '愉景灣', en: 'Discovery Bay', via: ['中環碼頭、東涌站或者欣澳站', 'Central Pier, Tung Chung or Sunny Bay']}, {lat: 22.3500, lng: 114.0600, r: 900, zh: '馬灣', en: 'Ma Wan', via: ['青衣站或者中環碼頭', 'Tsing Yi or Central Pier']}];
function noRouteWhy(){
  const z = NO_DATA.find(x => dist(x, from) < x.r || dist(x, to) < x.r);
  if (z) return L(`港住走未有${z.zh}渡輪同居民巴士嘅資料，所以計唔到。可以改用${z.via[0]}做起點或者目的地。`, `Rushing HK doesn’t have ferry or residents’ bus data for ${z.en} yet. Use ${z.via[1]} as the start or destination instead.`);
  const far = [from, to].filter(p => !endStops(p, R_END_WIDE).length);
  if (far.length) return L(`${far.map(p => `「${esc(labelOf(p))}」`).join('同')}附近 850 米內冇車站，可以改揀近大路嘅地方。`, `No stops within 850 m of ${far.map(p => `“${esc(labelOf(p))}”`).join(' or ')}. Try a place nearer a main road.`);
  return L('嗰個時間冇啱嘅車。可以試下轉出發時間。', 'Nothing suitable runs at that time. Try a different time.');
}
function drawRes(){
  const el = $('pRes');
  if (!results) return;
  // 「而家出發」：過咗出門時間（超過 1 分鐘）嘅方案即刻收起，唔會排喺頭位；全部都過咗就背景重新計
  if (mode === 'now' && !failed && !draft && results.length) {
    const keep = results.filter(o => o.walkOnly || o.leaveT >= now() - 60000);
    if (keep.length < results.length) {
      if (!bgRefresh) { bgRefresh = true; setTimeout(() => run(true).finally(() => { bgRefresh = false; }), 0); }
      if (keep.length) {
        const sig = results[open] && legsSig(results[open]);
        results = keep;
        // 打開咗嗰個方案冇咗：改為打開而家最好嗰個；用家本身收埋晒就保持收埋
        if (sig) { open = results.findIndex(o => legsSig(o) === sig); if (open < 0) open = 0; }
      }
    }
  }
  let html;
  if (failed) html = `<div class="hero"><h1>${L('連唔到網絡', 'Can’t connect')}</h1><p>${L('計唔到路線，唔係因為冇車。請檢查網絡再試。', 'Couldn’t plan the trip. This is a connection problem, not a lack of service.')}</p><button class="btn-y" data-retry type="button">${L('再試一次', 'Try again')}</button></div>`;
  else if (!results.length) html = `<div class="hero"><h1>${L('搵唔到路線', 'No routes found')}</h1><p>${mode === 'arrive' ? L('喺你揀嘅時間之前到唔切，試下揀遲啲嘅到達時間。', 'Nothing gets you there in time. Try a later arrival time.') : noRouteWhy()}</p>${mode === 'arrive' || !(minDay(at || now()) >= 1260 || minDay(at || now()) < 390) ? '' : `<button class="btn-d" type="button" data-first>${L('睇頭班車（朝早 6:30 出發）', 'See the first services (6:30 am)')}</button>`}</div>${taxiHtml()}`;
  else {
    const sl = SORT_UI.find(x => x[0] === sort) || SORT_UI[0];
    const head = mode === 'arrive' ? L(`${results.length} 個方案 · ${friendlyDT(at)} 前到 · 出門最遲排先（按時間表估）`, `${results.length} option${results.length === 1 ? '' : 's'} · arrive by ${friendlyDT(at)} · latest departure first (timetable)`)
      : `${draft ? L(`${results.length} 個方案`, `${results.length} option${results.length === 1 ? '' : 's'}`) : L(`${results.length} 個方案 · 按${sl[1]}排`, `${results.length} option${results.length === 1 ? '' : 's'} · ${sl[2].toLowerCase()} first`)}${mode === 'later' ? ' · ' + L(`${friendlyDT(at)} 出發（按時間表估）`, `leaving ${friendlyDT(at)} (timetable)`) : ' · ' + (draft ? L('先按時間表估，更新緊…', 'timetable estimate, updating…') : L('每分鐘自動更新', 'auto-updates every minute'))}`;
    const off = !navigator.onLine ? `<div class="notice"><p>${L('而家冇網絡：以下時間全部係時間表估算，未必準。', 'You’re offline. All times below are timetable estimates.')}</p></div>` : '';
    html = off + suggestHtml() + `<p class="lbl pad">${head}</p>` + results.map((o, i) => {
      const tot = Math.max(1, Math.round((o.arriveT - o.leaveT) / 60000)), lv = mins(o.leaveT);
      const xf = Math.max(0, o.legs.length - 1);
      const sched = mode !== 'now';
      const airTag = o.legs.some(l => isAirportBus(rt(l.key))) ? `<span class="est">${L('機場線', 'Airport bus')}</span>` : '';
      return `<article class="opt${i === open ? ' open' : ''}" data-i="${i}">
      <button class="opt-h" type="button" aria-expanded="${i === open}">
        <span class="opt-arr"><small>${L('約', 'Arrive')}</small>${hhmm(o.arriveT)}<small>${L('到', '')}</small></span>
        <span class="opt-m"><span class="legs">${rideChips(o)}</span>
        <small>${sched ? `<b class="go">${L(`${hhmm(o.leaveT)} 出門`, `Leave ${hhmm(o.leaveT)}`)}</b>` : lv < -1 ? `<b class="late">${L('已過出門時間', 'Leave time passed')}</b>` : lv <= 0 ? `<b class="go">${L('而家出門', 'Leave now')}</b>` : `<b class="go">${L(`${hhmm(o.leaveT)} 出門`, `Leave ${hhmm(o.leaveT)}`)}</b> <span class="nw">· ${L(`${lv} 分鐘後`, `in ${lv} min`)}</span>`}</small><small class="facts">${[L(`全程 ${tot} 分鐘`, `${tot} min in all`), !o.legs.length ? '' : xf ? L(`轉 ${xf} 次車`, `${xf} change${xf > 1 ? 's' : ''}`) : L('直達', 'direct'),
          !o.legs.length ? '' : o.fareUnknown ? (o.fare ? money(o.fare) + L(' 起', '+') : L('車費未知', 'fare unknown')) : money(o.fare), o.walkSum ? L(`行 ${o.walkSum} 分`, `walk ${o.walkSum} min`) : '', bbi(o) ? L('未計轉乘優惠', 'before transfer discount') : '', o.tun ? `<span class="late">${esc(tunTxt(o))}</span>` : o.jam >= 3 ? L(`塞車多 ${o.jam} 分鐘`, `+${o.jam} min traffic`) : '', airTag, o.unsure && !sched ? `<span class="est">${L('部分時間係估算', 'partly estimated')}</span>` : ''].filter(Boolean).map(x => `<span>${x}</span>`).join('')}</small></span></button>
      ${i === open ? `<div class="opt-x"><ol class="steps">${steps(o)}</ol>${bbiLinks(o)}${actions(o)}</div>` : ''}
    </article>`;
    }).join('') + taxiHtml();
  }
  // 內容冇變就唔重畫（每 20 秒檢查一次），免得閃、免得跳位
  if (el._html === html) return;
  setRes(html);
}
// 方案地圖：每程車一種顏色，畫出上落車站同轉車位
// 每個方案嘅掣：
// · 出門倒數只可以用喺 45 分鐘內出發：太遲就直接講清楚幾點先開到，同時俾「加入行事曆提醒」
// · 淨係行路嘅方案：睇地圖 + 用手機地圖步行導航
const COUNT_MAX = 45 * 60000;
function actions(o){
  const mapBtn = `<button class="btn-d big" data-map type="button">${icon.pin}<span>${L('睇地圖', 'Map')}</span></button>`;
  if (o.walkOnly) return `<div class="sh-btns"><a class="btn-y big" href="${esc(walkNavUrl())}" target="_blank" rel="noopener">${icon.walk}<span>${L('步行導航', 'Walking directions')}</span></a>${mapBtn}</div>`;
  const lv = mode === 'now' ? now() : o.leaveT;
  if (lv - now() > COUNT_MAX) return `<div class="sh-btns"><button class="btn-y big" data-cal type="button">${icon.bell}<span>${L('加入行事曆提醒', 'Add calendar reminder')}</span></button>${mapBtn}</div>
    <p class="hint opt-note">${L(`出門倒數喺出門前 45 分鐘先開到（${hhmm(o.leaveT - COUNT_MAX)} 起）。可以先加行事曆提醒，到時再返嚟開倒數。`, `The countdown opens 45 min before leaving (from ${hhmm(o.leaveT - COUNT_MAX)}). Add a calendar reminder for now.`)}</p>`;
  return `<div class="sh-btns"><button class="btn-y big" data-go type="button">${icon.door}<span>${L('開始出門倒數', 'Start leave countdown')}</span></button>${mapBtn}</div>`;
}
const IOS_UA = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const walkNavUrl = () => IOS_UA ? `https://maps.apple.com/?saddr=${from.lat},${from.lng}&daddr=${to.lat},${to.lng}&dirflg=w`
  : `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${to.lat},${to.lng}&travelmode=walking`;
// 遲啲先出發嘅方案：下載一個行事曆提醒（出門前 5 分鐘 + 出門時各響一次）
// iCalendar 文字要跳脫 \ , ; 同換行（RFC 5545）
const icsTxt = s => String(s).replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');
function calReminder(o){
  const stamp = t => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const first = o.legs[0], name = first ? routeLabel(rt(first.key)) : '';
  const title = L(`港住走：${hhmm(o.leaveT)} 出門${name ? '搭 ' + name : ''}`, `Rushing HK: leave ${hhmm(o.leaveT)}${name ? ' for ' + name : ''}`);
  const desc = L(`去 ${labelOf(to)}，約 ${hhmm(o.arriveT)} 到。出門前返嚟港住走睇最新班次。`, `To ${labelOf(to)}, arrive ~${hhmm(o.arriveT)}. Check Rushing HK for live times before leaving.`);
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HKGO//Plan//ZH', 'BEGIN:VEVENT', `UID:hkgo-plan-${Date.now()}@hkgo`, `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(o.leaveT)}`, `DTEND:${stamp(o.arriveT)}`, `SUMMARY:${icsTxt(title)}`, `DESCRIPTION:${icsTxt(desc)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsTxt(title)}`, 'TRIGGER:-PT5M', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const url = URL.createObjectURL(new Blob([ics], {type: 'text/calendar;charset=utf-8'}));
  const a = document.createElement('a'); a.href = url; a.download = 'hkgo-leave.ics'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  toast(L('打開檔案就加到行事曆；出門前 5 分鐘會提你', 'Open the file to add it. It alerts 5 min before'), 4500);
}
function planMap(o){
  openSheet(`<div class="sh-head"><div><b>${L('行程地圖', 'Trip map')}</b><small>${esc(labelOf(from))} → ${esc(labelOf(to))}</small></div></div><div class="pmap" id="pmap"></div>`, async card => {
    try {
      const el = card.querySelector('#pmap');
      const m = await makeMap(el, from, 14), Lf = window.L, all = [[from.lat, from.lng]];
      // 步行段：虛線
      const xy = p => [p.lat, p.lng], foot = (a, b) => { if (a && b && dist(a, b) > 25) Lf.polyline([xy(a), xy(b)], {color: '#1b1b1a', weight: 4, opacity: .75, dashArray: '2 8', className: 'foot'}).addTo(m); };
      let prev = from;
      o.legs.forEach((l, i) => {
        const r = rt(l.key), st = r.stops[l.co].slice(l.bseq, l.aseq + 1).map(stopLoc).filter(Boolean).map(xy);
        foot(prev, stopLoc(l.board)); prev = stopLoc(l.alight);
        const c = l.co === 'mtr' ? lineColor(r.route) : l.co === 'lightRail' ? lrtColor(r.route) : FERRY.has(l.co) ? '#4aa3df' : coColor(l.co);
        if (st.length) { const line = Lf.polyline(st, {color: c, weight: 6, opacity: .95}).addTo(m); all.push(...st);
          roadPath(r, l.co).then(x => { if (x && el._map === m) { line.setLatLngs(x.pts.slice(x.at[l.bseq], x.at[l.aseq] + 1).map(xy)); m.fire('names'); } });      // 有真實行車路徑就換走直線
          Lf.marker(st[0], {icon: pin(String(i + 1), 'board', 26)}).bindTooltip(stopName(l.board)).addTo(m);
          Lf.marker(st[st.length - 1], {icon: pin('', 'alight', 16)}).bindTooltip(stopName(l.alight)).addTo(m); }
      });
      if (o.legs.length) foot(prev, to);
      all.push([to.lat, to.lng]);
      if (o.walkOnly) Lf.polyline([[from.lat, from.lng], [to.lat, to.lng]], {color: '#ffc917', weight: 4, dashArray: '6 8'}).addTo(m);
      Lf.marker([from.lat, from.lng], {icon: pin(L('起', 'A'), 'sel', 26)}).addTo(m);
      Lf.marker([to.lat, to.lng], {icon: pin(L('到', 'B'), 'sel', 26)}).addTo(m);
      m.fitBounds(Lf.latLngBounds(all), {padding: [24, 24]});
    } catch { card.querySelector('#pmap').innerHTML = `<p class="loading">${L('地圖載入唔到', 'Map unavailable')}</p>`; }
  });
}
function onRes(e){
  if (e.target.closest('[data-retry]')) { run(); return; }
  const q = e.target.closest('[data-q]');
  if (e.target.closest('[data-first]')) { const t = at || now(), m = hkMidnight() + Math.floor((t - hkMidnight()) / 864e5) * 864e5 + 390 * 60000; mode = 'later'; at = m > t ? m : m + 864e5; savePlanState(); paintCtlRef(); run(false, false, true); return; }
  if (e.target.closest('[data-taxi]')) { openTaxi(from, to); return; }
  if (q) { const x = quick[+q.dataset.q]; if (x) { to = toPoint({...x.p, label: x.t === x.p.label || x.rec ? x.p.label : x.t}); $('pTo').value = labelOf(to); saveFT(); run(false, false, true); } return; }
  if (e.target.closest('[data-setplaces]')) { go('saved'); return; }
  if (e.target.closest('[data-clearrec]')) { store.del('planRecent'); drawEmpty(); return; }
  const sv = e.target.closest('[data-save]');
  if (sv) {
    const k = sv.dataset.save, v = {lat: to.lat, lng: to.lng, label: labelOf(to)};
    if (k === 'no') { store.set('destNo', [...store.get('destNo', []), dkey(to)]); }
    else { if (k === 'home') places.home = v; else if (k === 'work') places.work = v; else places.custom = [...(places.custom || []), v]; savePlaces(); toast(L('已儲存', 'Saved')); }
    $('pRes')._html = ''; drawRes(); return;
  }
  const art = e.target.closest('.opt'); if (!art) return;
  const i = +art.dataset.i;
  if (e.target.closest('[data-map]')) { planMap(results[i]); return; }
  if (e.target.closest('[data-cal]')) { calReminder(results[i]); return; }
  if (e.target.closest('[data-go]')) {
    startTrip({...toTrip(results[i], from, to), alts: {from, to}}); return;
  }
  if (e.target.closest('.opt-h')) { open = open === i ? -1 : i; drawRes(); }
}
