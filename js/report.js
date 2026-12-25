// 港住走 · 每月報告：由出門倒數自動記低每程車嘅車費、時間同路線
// 只記路線、車費、分鐘同時間，唔會記低由邊度去邊度
import {S, $, esc, store, L, hhmm, money, routeLabel, lineName, icon, now, toast} from './core.js';
import {openPage, back, openSheet, closeSheet} from './ui.js';
import {fareGroups} from './plan.js';

const KEY = 'tripLog', MAX = 600;
const all = () => { const v = store.get(KEY, []); return Array.isArray(v) ? v.filter(e => e && isFinite(e.t)) : []; };
const put = list => store.set(KEY, list.slice(-MAX));
const monthOf = t => new Date(t + 288e5).toISOString().slice(0, 7);
const shift = (m, n) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); };
const monthName = m => { const [y, mo] = m.split('-').map(Number); return S.set.lang === 'en' ? new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'}) : `${y}年${mo}月`; };

function entry(trip, arriveT){
  const legs = trip.legs.filter(l => S.DB.routeList[l.key]);
  let fare = 0, unk = false;
  for (const g of fareGroups(legs)) g.f == null ? unk = true : fare += g.f;
  const left = trip.left0 || now();
  return {id: trip.startedAt, t: left, fare: Math.round(fare * 10) / 10, ...(unk ? {unk: 1} : {}), min: Math.max(1, Math.round((arriveT - left) / 60000)),
    lines: legs.map(l => { const r = S.DB.routeList[l.key]; return l.co === 'mtr' ? 'mtr:' + r.route : routeLabel(r); })};
}
// 出咗門先記；到埗再用實際時間更新
export function logStart(trip, arriveT){ put([...all().filter(e => e.id !== trip.startedAt), entry(trip, arriveT)].sort((a, b) => a.t - b.t)); }
export function logDone(trip){ if (all().some(e => e.id === trip.startedAt)) logStart(trip, now() + (trip.walkEnd || 0) * 60000); }
export function logCancel(trip){ const l = all(); if (l.some(e => e.id === trip.startedAt)) put(l.filter(e => e.id !== trip.startedAt)); }

// 公共交通費用補貼計劃（運輸署）：每月超出 $500 嘅部分補貼三分之一，上限 $400（2025 年 6 月起）
export const subsidy = fare => fare <= 500 ? 0 : Math.min(400, Math.round((fare - 500) / 3 * 10) / 10);
export function monthStats(m){
  const list = all().filter(e => monthOf(e.t) === m), by = new Map();
  for (const e of list) for (const k of new Set(e.lines)) by.set(k, (by.get(k) || 0) + 1);
  return {list, n: list.length, fare: list.reduce((a, e) => a + (e.fare || 0), 0), min: list.reduce((a, e) => a + (e.min || 0), 0), unk: list.some(e => e.unk), lines: [...by].sort((a, b) => b[1] - a[1])};
}
const lname = k => k.startsWith('mtr:') ? lineName(k.slice(4)) : k;
const dur = m => m < 60 ? L(`${m} 分鐘`, `${m} min`) : L(`${Math.floor(m / 60)} 小時 ${m % 60} 分`, `${Math.floor(m / 60)} h ${m % 60} min`);
export const reportLine = () => { const s = monthStats(monthOf(now())); return s.n ? L(`今個月 ${s.n} 程，${money(s.fare)}`, `${s.n} trip${s.n === 1 ? '' : 's'} this month, ${money(s.fare)}`) : L('用出門倒數，就會自動記低', 'Fills in as you use the countdown'); };

export function openReport(){
  let m = monthOf(now());
  const pg = openPage('sub');
  const draw = () => {
    const s = monthStats(m), p = monthStats(shift(m, -1)), sub = subsidy(s.fare), top = s.lines[0]?.[1] || 1, cur = m === monthOf(now());
    const gap = s.fare - p.fare;
    pg.innerHTML = `<header class="pg-h stuck"><button class="round" data-r="back" type="button" aria-label="${L('返回', 'Back')}">${icon.back}</button><b>${L('每月報告', 'Monthly report')}</b></header>
    <div class="wrap narrow">
      <div class="mnav"><button class="round" data-r="prev" type="button" aria-label="${L('上個月', 'Previous month')}">${icon.back}</button><h1>${monthName(m)}</h1><button class="round" data-r="next" type="button" aria-label="${L('下個月', 'Next month')}"${cur ? ' disabled' : ''}>${icon.chev}</button></div>
      ${!s.n ? `<p class="lead">${L('呢個月未有紀錄。', 'Nothing recorded this month.')}</p><p class="hint">${L('用「開始出門倒數」並撳「我出咗門」，嗰程就會記低。', 'Start a countdown and tap “I’ve left”, and the trip is recorded.')}</p>` : `
      <p class="lbl">${L('車費', 'Fares')}</p><p class="rp-big">${money(s.fare)}</p>
      <p class="hint">${p.n ? (Math.abs(gap) < .05 ? L('同上個月一樣', 'Same as last month') : L(`比上個月${gap > 0 ? '多' : '少'} ${money(Math.abs(gap))}`, `${money(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'} than last month`)) : L('上個月未有紀錄，暫時比較唔到', 'No record last month to compare')}${s.unk ? L('，部分路線冇車費資料', '; some routes have no fare data') : ''}</p>
      <div class="rp-2"><div><b>${s.n}</b><small>${L('程車', s.n === 1 ? 'trip' : 'trips')}</small></div><div><b>${dur(s.min)}</b><small>${L('由出門到目的地', 'door to door')}</small></div></div>
      <section class="card"><h2 class="sec0">${L('最常搭', 'Most used')}</h2>${s.lines.slice(0, 5).map(([k, n]) => `<div class="rp-l"><span>${esc(lname(k))}</span><i style="--w:${Math.round(n / top * 100)}%"></i><b>${n}</b></div>`).join('')}</section>
      <section class="card"><h2 class="sec0">${L('政府車費補貼', 'Government fare subsidy')}</h2><p class="rp-s">${sub ? L(`估計可以攞返 <b>${money(sub)}</b>`, `You may get back about <b>${money(sub)}</b>`) : L(`仲差 <b>${money(500 - s.fare)}</b> 先有補貼`, `<b>${money(500 - s.fare)}</b> below the subsidy threshold`)}</p>
      <p class="hint">${L('每月合資格車費超出 $500 嘅部分補貼三分之一，上限 $400。呢度只計到有用倒數嘅行程，亦未計巴士轉乘優惠，實際金額以運輸署為準。', 'One third of eligible monthly fares above $500, up to $400. This only counts trips tracked here; the Transport Department decides the actual amount.')}</p></section>
      <details class="more"><summary>${L(`睇晒 ${s.n} 程`, `All ${s.n} trips`)}</summary>${[...s.list].reverse().map(e => `<div class="rp-t"><span>${new Date(e.t + 288e5).getUTCDate()}${L('日', '')} ${hhmm(e.t)}</span><span>${esc(e.lines.map(lname).join(L(' 轉 ', ' + ')))}</span><b>${e.unk ? '—' : money(e.fare)}</b></div>`).join('')}</details>
      <button class="lk" data-r="clear" type="button">${L('清除呢個月嘅紀錄', 'Clear this month')}</button>`}
    </div>`;
  };
  pg.onclick = e => {
    const a = e.target.closest('[data-r]')?.dataset.r; if (!a) return;
    if (a === 'back') back();
    else if (a === 'prev' || a === 'next') { m = shift(m, a === 'prev' ? -1 : 1); draw(); }
    else if (a === 'clear') openSheet(`<h2 class="sh-title">${L(`清除${monthName(m)}嘅紀錄？`, `Clear ${monthName(m)}?`)}</h2><p class="hint">${L('清除咗攞唔返。', 'This can’t be undone.')}</p><div class="sh-btns"><button class="btn-y big" id="rpYes" type="button">${L('清除', 'Clear')}</button><button class="btn-d big" data-close type="button">${L('保留', 'Keep')}</button></div>`,
      c => { c.querySelector('#rpYes').onclick = () => closeSheet(() => { put(all().filter(x => monthOf(x.t) !== m)); draw(); toast(L('已清除', 'Cleared')); }); });
  };
  draw();
}
