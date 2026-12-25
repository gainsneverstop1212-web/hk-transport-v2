// 港住走 · 聽日返工：前一晚就計好聽朝幾點起身、幾點出門，一撳加入行事曆（鎖咗機都會響）
// 只用時間表同屋企、公司兩個地點計，全部喺部機度做；朝早打開 app 會換返實時班次
import {S, $, esc, store, L, hhmm, now, dist, dayIdxAt, icon, toast, tilesFor, setFlaps, routeLabel} from './core.js';
import {openPage, back, on, emit, places} from './ui.js';
import {planTrip, planTo} from './plan.js';
import {saveIcs} from './ics.js';

const EARLY = 5 * 60000;                                   // 預早 5 分鐘到
const DAYS = {5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6]};
const okCfg = c => c && c.at >= 0 && c.at < 1440 && c.ready >= 0 && c.ready <= 240 && DAYS[c.days] ? c : null;
const cfg = () => okCfg(store.get('morning', null));
const midnight = off => { const d = new Date(now() + 288e5); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + off) - 288e5; };
const fmt = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
// 下一個返工日（公眾假期當星期日）；最多望到一星期後
function nextWork(c){
  for (let off = 0; off < 8; off++) { const t = midnight(off) + c.at * 60000; if (t - now() > 1.25 * 3600e3 && DAYS[c.days].includes(dayIdxAt(off))) return {t, off}; }
  return null;
}
const workName = () => places.work?.name || L('公司／學校', 'work');
let job = null, pg = null;
const keyOf = (c, w) => [w.t, c.at, places.home?.lat, places.home?.lng, places.work?.lat, places.work?.lng, S.set.lang].join('|');
// 計好會存低：之後開 app 即刻見到，冇網都有
async function solve(c){
  const w = nextWork(c); if (!w || !places.home || !places.work) return null;
  const key = keyOf(c, w), hit = store.get('morningPlan', null);
  if (hit?.key === key && (hit.none || hit.o)) return hit;
  if (job?.key !== key) job = {key, p: (async () => {
    const list = await planTrip({...places.home, kind: 'home'}, {...places.work, label: workName()}, 3, {arriveBy: w.t - EARLY, sort: 'arrive'});
    const o = list.find(x => x.legs.length), x = o ? {key, t: w.t, o: {leaveT: o.leaveT, arriveT: o.arriveT, legs: o.legs.map(l => ({key: l.key, co: l.co}))}} : {key, t: w.t, none: true};
    store.set('morningPlan', x); return x;
  })().catch(() => null).finally(() => { job = null; })};
  return job.p;
}
const names = o => o.legs.map(l => routeLabel(S.DB.routeList[l.key])).join(L(' 轉 ', ' then '));
const dayWord = t => { const d = Math.round((Math.floor((t + 288e5) / 864e5)) - Math.floor((now() + 288e5) / 864e5)), wd = new Date(t + 288e5).getUTCDay(); return d === 0 ? L('今日', 'Today') : d === 1 ? L('聽日', 'Tomorrow') : L('星期' + '日一二三四五六'[wd], ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][wd]); };
const evening = () => { const h = new Date(now() + 288e5).getUTCHours(); return h >= 19 || h < 4; };
// 夜晚喺屋企：首頁個大字就係聽朝幾點出門（唔會叫你夜晚 10 點返公司）
export function morningHero(){
  const c = cfg(); if (!c || !evening() || !places.home || !places.work) return null;
  const w = nextWork(c); if (!w || w.t - now() > 20 * 3600e3) return null;
  const x = store.get('morningPlan', null);
  if (x?.key !== keyOf(c, w)) { solve(c).then(y => { if (y?.o) emit('morning'); }); return null; }
  if (!x.o || !x.o.legs.every(l => S.DB.routeList[l.key])) return null;
  return {big: hhmm(x.o.leaveT), html: `<h1 class="clk"><span class="flaps" id="hFlap" aria-hidden="true"></span><span class="sr" id="hSr"></span><span class="w" aria-hidden="true">${L('出門', 'Leave')}</span></h1>
    <p class="lead">${L(`<b>${hhmm(x.o.leaveT - c.ready * 60000)}</b> 起身，搭 ${esc(names(x.o))}`, `Up at <b>${hhmm(x.o.leaveT - c.ready * 60000)}</b>, take ${esc(names(x.o))}`)}</p><p class="facts1">${L(`約 ${hhmm(x.o.arriveT)} 到，按時間表計`, `Arrive ~${hhmm(x.o.arriveT)}, by timetable`)}</p>
    <button class="btn-y big" type="button" data-h="morning">${L('設定起身提醒', 'Set reminders')}</button>`, day: dayWord(x.t)};
}
export const atNight = evening;
/* 首頁夜晚嗰行：淨係翌日要返工先出現 */
export function morningRow(){
  if (!places.home || !places.work) return '';
  const h = new Date(now() + 288e5).getUTCHours(); if (h < 19 && h >= 4) return '';
  const row = (b, s) => `<button class="tool-r" type="button" data-h="morning"><span class="plc-t"><b>${b}</b><small>${s}</small></span>${icon.chev}</button>`;
  const c = cfg(); if (!c) return dayIdxAt(h >= 19 ? 1 : 0) % 6 ? row(L('聽日幾點起身？', 'When to get up tomorrow?'), L('講低幾點返工，每晚計好俾你', 'Say when work starts and we work it out nightly')) : '';
  const w = nextWork(c); if (!w || w.t - now() > 20 * 3600e3) return '';
  const x = store.get('morningPlan', null);
  if (x?.key !== keyOf(c, w)) { solve(c).then(y => { if (y) emit('morning'); }); return row(L('聽日返工', 'Work tomorrow'), L('計緊聽朝幾點出門…', 'Working out when to leave…')); }
  if (!x.o || !x.o.legs.every(l => S.DB.routeList[l.key])) return '';
  return row(L(`聽朝 ${hhmm(x.o.leaveT - c.ready * 60000)} 起身，${hhmm(x.o.leaveT)} 出門`, `Up at ${hhmm(x.o.leaveT - c.ready * 60000)}, leave at ${hhmm(x.o.leaveT)}`), L(`搭 ${esc(names(x.o))}，${fmt(c.at)} 前到`, `${esc(names(x.o))}, there before ${fmt(c.at)}`));
}
/* 天文台九天預報：嗰日凍唔凍、落唔落雨 */
let fc = null, fcAt = 0;
async function forecast(t){
  if (!fc || Date.now() - fcAt > 36e5) { fc = await fetch('https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=fnd&lang=' + (S.set.lang === 'en' ? 'en' : 'tc')).then(r => r.json()); fcAt = Date.now(); }
  const d = new Date(t + 288e5).toISOString().slice(0, 10).replace(/-/g, ''), x = (fc.weatherForecast || []).find(y => y.forecastDate === d); if (!x) return '';
  const lo = x.forecastMintemp?.value, hi = x.forecastMaxtemp?.value, wet = /^(High|Medium High|Medium|高|中高|中)$/.test(x.PSR || '');
  return `${lo}–${hi}°C${wet ? L('，好可能落雨，帶遮', ', rain likely, take an umbrella') : L('，落雨機會低', ', rain unlikely')}${lo <= 12 ? L('，好凍，著多件衫', ', cold, wrap up') : ''}`;
}
export function openMorning(){
  let c = cfg() || {at: 540, ready: 45, days: 5}, x = null, wx = '', my = 0;
  const p = pg = openPage('sub'); p.addEventListener('close', () => { if (pg === p) pg = null; });
  const seg = (k, list) => `<div class="seg sm" role="group">${list.map(([v, n]) => `<button type="button" data-m="${k}" data-v="${v}" aria-pressed="${c[k] === v}">${n}</button>`).join('')}</div>`;
  const draw = () => {
    if (pg !== p) return;
    const typing = document.activeElement?.id === 'moAt' && p.contains(document.activeElement);
    const ready = places.home && places.work, o = x?.o;
    const head = !ready ? `<h1 class="mt-t">${L('先設定屋企同公司', 'Set Home and Work first')}</h1><p class="lead">${L('去「我的」加返兩個地點，就計到。', 'Add both places under Me, then come back.')}</p>`
      : o ? `<p class="lbl">${L(`${dayWord(x.t)}出門`, `${dayWord(x.t)}, leave at`)}</p><h1 class="lst-t"><span class="sr">${hhmm(o.leaveT)}</span><span class="flaps" aria-hidden="true" id="moT"></span></h1>
        <p class="lst-s">${L(`${hhmm(o.leaveT - c.ready * 60000)} 起身，約 ${hhmm(o.arriveT)} 到`, `Up at ${hhmm(o.leaveT - c.ready * 60000)}, arrive ~${hhmm(o.arriveT)}`)}</p><div class="mt-v">${o.legs.map(l => tilesFor(S.DB.routeList[l.key])).join('<span class="lc-sep" aria-hidden="true">›</span>')}</div>${wx ? `<p class="fc">${esc(wx)}</p>` : ''}`
      : `<h1 class="mt-t">${x?.none ? L('嗰個時間搵唔到車', 'No trip found for that time') : L('計緊…', 'Working it out…')}</h1>`;
    // 揀緊時間：淨係換上面嘅答案，唔郁個輸入格，費事 iPhone 個滾輪轉到一半閂咗
    if (typing) p.querySelector('#moH').innerHTML = head;
    else p.innerHTML = `<header class="pg-h stuck"><button class="round" data-m="back" type="button" aria-label="${L('返回', 'Back')}">${icon.back}</button><b>${L('聽日返工', 'Work tomorrow')}</b></header>
    <div class="wrap narrow"><div id="moH">${head}</div>
      ${ready ? `<section class="card mo-c"><label class="set-r"><span>${L('幾點前要到', 'Be there by')}</span><input class="mo-i" type="time" id="moAt" value="${fmt(c.at)}"></label>
        <div class="set-r"><span>${L('起身到出門（分鐘）', 'Getting ready (min)')}</span>${seg('ready', [[20, '20'], [30, '30'], [45, '45'], [60, '60'], [90, '90']])}</div>
        <div class="set-r"><span>${L('邊幾日返工', 'Work days')}</span>${seg('days', [[5, L('一至五', 'Mon–Fri')], [6, L('一至六', 'Mon–Sat')], [7, L('每日', 'Daily')]])}</div></section>
      ${o ? `<button class="btn-y big" type="button" data-m="cal">${icon.bell}<span>${L('起身同出門都叫我', 'Remind me to get up and leave')}</span></button><div class="trip-links"><button class="lk" type="button" data-m="more">${L('睇其他路線', 'Other routes')}${icon.chev}</button></div>` : ''}
      <p class="hint">${L('提醒會加入手機行事曆，鎖咗機都會響。時間按時間表計，已預早 5 分鐘；朝早打開 app 會用返實時班次。公眾假期當放假。', 'Reminders go into your phone’s calendar, so they ring even when locked. Based on timetables with 5 minutes to spare; the app switches to live times in the morning. Public holidays count as days off.')}</p>` : ''}</div>`;
    if (o) setFlaps($('moT'), hhmm(o.leaveT));
  };
  const run = async save => {
    if (save) { store.set('morning', c); emit('morning'); }
    const n = ++my; if (x && !(x.key === keyOf(c, nextWork(c) || {}))) x = null; draw();
    const y = await solve(c); if (n !== my || pg !== p) return;
    x = y || {none: true}; draw();
    if (y?.t) forecast(y.t).then(s => { if (n === my && s) { wx = s; draw(); } }).catch(() => {});
  };
  p.addEventListener('change', e => { if (e.target.id !== 'moAt') return; const m = /^(\d\d):(\d\d)$/.exec(e.target.value); if (m) { c = {...c, at: +m[1] * 60 + +m[2]}; run(true); } });
  p.addEventListener('focusout', e => { if (e.target.id === 'moAt') setTimeout(draw, 200); });
  p.addEventListener('click', e => {
    const b = e.target.closest('[data-m]'); if (!b) return; const a = b.dataset.m;
    if (a === 'back') back();
    else if (a === 'ready' || a === 'days') { c = {...c, [a]: +b.dataset.v}; run(true); }
    else if (a === 'more') p.close(() => planTo({...places.work, label: workName()}, {...places.home, label: L('屋企', 'Home'), kind: 'home'}, x.t - EARLY));
    else if (a === 'cal' && x?.o) {
      const o = x.o, up = o.leaveT - c.ready * 60000, by = L(`搭 ${names(o)}，約 ${hhmm(o.arriveT)} 到`, `${names(o)}, arrive ~${hhmm(o.arriveT)}`);
      store.set('morning', c);
      saveIcs([{start: Math.floor(up / 60000) * 60000, end: up + 5 * 60000, title: L('港住走：起身喇', 'Rushing HK: time to get up'), desc: L(`${hhmm(o.leaveT)} 出門，${by}`, `Leave at ${hhmm(o.leaveT)}, ${by}`)}, {start: Math.floor(o.leaveT / 60000) * 60000, end: o.arriveT, title: L('港住走：出門返工', 'Rushing HK: leave for work'), desc: by}], 'hkgo-morning.ics');
      toast(L('打開檔案就可以加入行事曆', 'Open the file to add it to your calendar'), 5000);
    }
  });
  run(false);      // 淨係打開唔好寫低：費事同步嗰陣蓋走第二部機啱啱改嘅設定
}
