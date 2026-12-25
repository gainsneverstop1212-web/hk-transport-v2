// 港住走 · 約人模式：揀地點同時間，逐個人計幾點出門，大家先會同時到
// 冇伺服器：分享嘅連結只有地點同時間，朋友嘅出發地點只會存喺你部機
import {inText, S, esc, store, L, hhmm, mins, now, dist, inHK, icon, toast, tilesFor} from './core.js';
import {openPage, back, on, emit} from './ui.js';
import {planTrip, planTo, friendlyDT, localDT, fromLocalDT} from './plan.js';
import {pickPlace} from './saved.js';
import {pushJob} from './push.js';

const PUBLIC = 'https://rushing-hk-82c6e.web.app/';
let meet = store.get('meet', null), pg = null, res = new Map(), token = 0;
if (meet && !(meet.at > now() - 3600e3)) meet = null;
if (meet && !Array.isArray(meet.people)) meet.people = [];
const save = () => { store.set('meet', meet); emit('meet'); };
const fresh = () => ({dest: null, at: Math.ceil((now() + 5400e3) / 900e3) * 900e3, me: null, people: []});
const meFrom = () => meet.me || (S.here ? {lat: S.here.lat, lng: S.here.lng, label: S.here.mode === 'manual' ? S.here.label : L('你嘅位置', 'Your location'), noDoor: !!S.here.noDoor, mode: S.here.mode || null, acc: S.here.acc || null} : null);
const rows = () => [{me: true, name: L('你', 'You'), from: meFrom()}, ...meet.people];
export const meetLine = () => meet?.dest ? `${friendlyDT(meet.at)} · ${meet.dest.label}` : L('幾個人各自出發，計大家幾點出門', 'Work out when everyone should leave');
export function meetSoon(){
  if (!meet?.dest || meet.at < now() || meet.at - now() > 6 * 3600e3) return null;
  const o = res.get(0)?.o;
  return {title: L(`${hhmm(meet.at)} 約咗喺 ${meet.dest.label}`, `Meeting at ${meet.dest.label}, ${hhmm(meet.at)}`), sub: o ? L(`${hhmm(o.leaveT)} 出門`, `Leave ${hhmm(o.leaveT)}`) : L('睇幾點要出門', 'See when to leave')};
}
export function meetLink(){
  const p = new URLSearchParams({la: meet.dest.lat.toFixed(5), ln: meet.dest.lng.toFixed(5), to: meet.dest.label, at: Math.round(meet.at / 60000)});
  const base = /^https?:$/.test(location.protocol) && !/^(localhost|127\.)/.test(location.hostname) ? location.href : PUBLIC;
  return new URL('./', base).href.split('#')[0] + '#meet=' + encodeURIComponent(p.toString());
}
// 朋友開條連結：檢查清楚先用
export function readLink(hash){
  if (!hash.startsWith('#meet=')) return null;
  try {
    const p = new URLSearchParams(decodeURIComponent(hash.slice(6))), d = {lat: +p.get('la'), lng: +p.get('ln'), label: String(p.get('to') || '').slice(0, 60)}, at = +p.get('at') * 60000;
    return d.label && inHK(d) && isFinite(at) && at > 0 ? {dest: d, at} : null;
  } catch { return null; }
}
export function initMeet(){
  const open = () => {
    const x = readLink(location.hash);
    if (!location.hash.startsWith('#meet=')) return;
    history.replaceState(history.state, '', location.pathname + location.search);
    if (!x) { toast(L('呢條約人連結有問題，請朋友再分享一次', 'This meet-up link is broken. Ask for a new one'), 4500); return; }
    if (x.at < now()) { toast(L('呢個約會時間已經過咗', 'That meet-up time has passed'), 4500); return; }
    if (!(meet?.dest && dist(meet.dest, x.dest) < 60 && meet.at === x.at)) { meet = {...fresh(), ...x}; res.clear(); save(); }
    if (!pg) openMeet(); else calc();
  };
  window.addEventListener('hashchange', open);
  on('here', () => { if (pg && meet && !meet.me && !res.get(0)?.o && !res.get(0)?.busy) calc(0); });
  open();
}
async function calc(only){
  if (!meet?.dest) { draw(); return; }
  const my = only == null ? ++token : token, list = rows();
  if (only == null) res.clear();
  const todo = list.map((r, i) => i).filter(i => (only == null || i === only) && list[i].from);
  for (const i of todo) res.set(i, {busy: true});
  draw();
  for (const i of todo) {
    let out;
    try {
      const [o] = await planTrip(list[i].from, meet.dest, 1, {arriveBy: meet.at});
      if (o) out = {o};
      else { const [n] = await planTrip(list[i].from, meet.dest, 1); out = {late: n?.arriveT || null}; }
    } catch { out = {err: true}; }
    if (my !== token || !meet) return;
    res.set(i, out); draw();
  }
  const o = res.get(0)?.o;
  pushJob('meet', o && o.leaveT > now() ? {at: o.leaveT - 5 * 60000, title: L(`5 分鐘後出門去 ${meet.dest.label}`, `Leave in 5 min for ${meet.dest.label}`), body: L(`約咗 ${hhmm(meet.at)}，按時間表估算`, `Meeting at ${hhmm(meet.at)}, timetable estimate`)} : null);
}
const via = o => o.walkOnly ? L('行路去', 'Walk') : o.legs.map(l => tilesFor(S.DB.routeList[l.key])).join('<span class="lc-sep" aria-hidden="true">›</span>');
function rowHtml(r, i){
  const x = res.get(i), nameId = `mn${i}`;
  let right = '', sub = '';
  if (!r.from) right = '';
  else if (x?.busy) right = `<small>${L('計緊…', 'Working…')}</small>`;
  else if (x?.o) { right = `<b>${hhmm(x.o.leaveT)}</b><small>${L('出門', 'leave')}</small>`; sub = `<div class="mt-v">${via(x.o)}<small>${L(`全程 ${Math.round((x.o.arriveT - x.o.leaveT) / 60000)} 分鐘`, `${Math.round((x.o.arriveT - x.o.leaveT) / 60000)} min`)}</small></div>`; }
  else if (x?.late !== undefined) right = `<small class="late">${x.late ? L(`最快 ${hhmm(x.late)} 到`, `Earliest ${hhmm(x.late)}`) : L('搵唔到路線', 'No route')}</small>`;
  else if (x?.err) right = `<small class="late">${L('計唔到', 'Failed')}</small>`;
  return `<li><div class="mt-h">${r.me ? `<b class="mt-n">${r.name}</b>` : `<input class="mt-n" id="${nameId}" data-n="${i - 1}" maxlength="12" autocomplete="off" value="${esc(r.name)}" aria-label="${L('朋友個名', 'Friend’s name')}">`}<span class="mt-r">${right}</span></div>
    <div class="mt-f"><button class="lk" type="button" data-m="from" data-i="${i}">${r.from ? L('由 ', 'From ') + esc(inText(r.from.label)) : L('揀出發地點', 'Choose a starting point')}${icon.chev}</button>${r.me ? '' : `<button class="round" type="button" data-m="del" data-i="${i - 1}" aria-label="${esc(L('刪除 ', 'Remove ') + r.name)}">${icon.x}</button>`}</div>${sub}</li>`;
}
function draw(){
  if (!pg) return;
  const ae = document.activeElement;
  if (ae?.dataset?.n != null && pg.contains(ae)) return;       // 打緊名就唔好重畫
  const list = rows(), late = [...res.values()].map(x => x.late).filter(Boolean), ok = meet.dest && [...res.values()].some(x => x.o);
  const next = late.length ? Math.ceil((Math.max(...late) + 5 * 60000) / 300000) * 300000 : 0;
  const warn = next ? `<p class="wx wx-amber"><span>${L('有人趕唔切。', 'Someone can’t make it. ')}<button type="button" class="in" data-m="later" data-t="${next}">${L(`改為 ${hhmm(next)}`, `Move to ${hhmm(next)}`)}</button></span></p>` : '';
  // 揀緊時間：淨係換下面嘅結果，唔郁個輸入格，費事 iPhone 個滾輪轉到一半閂咗
  if (ae?.id === 'mtAt' && pg.contains(ae)) { pg.querySelector('#mtW').innerHTML = warn; pg.querySelector('.mt-l').innerHTML = list.map(rowHtml).join(''); return; }
  pg.innerHTML = `<header class="pg-h stuck"><button class="round" data-m="back" type="button" aria-label="${L('返回', 'Back')}">${icon.back}</button><b>${L('約人', 'Meet up')}</b></header>
  <div class="wrap narrow">
    <h1 class="mt-t">${meet.dest ? esc(meet.dest.label) : L('喺邊度等？', 'Where to meet?')}</h1>
    <div class="mt-c"><button class="btn-d" type="button" data-m="dest">${meet.dest ? L('改地點', 'Change place') : L('揀地點', 'Choose place')}</button>
    <label class="mt-at"><span>${L('幾點到', 'Arrive at')}</span><input type="datetime-local" id="mtAt" value="${localDT(meet.at)}" min="${localDT(now())}"></label></div>
    <div id="mtW">${warn}</div>
    <section class="card"><ul class="mt-l">${list.map(rowHtml).join('')}</ul><button class="btn-d sm" type="button" data-m="add">${L('加朋友', 'Add a friend')}</button></section>
    ${meet.dest ? `<button class="btn-y big" type="button" data-m="share">${icon.share}<span>${L('分享俾朋友', 'Share')}</span></button>` : ''}
    ${ok && res.get(0)?.o ? `<div class="trip-links"><button class="lk" type="button" data-m="plan">${L('睇我嘅路線', 'My route')}${icon.chev}</button><button class="lk" type="button" data-m="end">${L('取消約會', 'Cancel meet-up')}</button></div>` : meet.dest ? `<button class="lk" type="button" data-m="end">${L('取消約會', 'Cancel meet-up')}</button>` : ''}
    <p class="hint">${L('出門時間按時間表估算，臨出門睇返首頁嘅實時到站。朋友開連結會自己計佢嗰程，連結只有地點同時間。', 'Leave times are timetable estimates, so check live arrivals before going. Friends work out their own trip from the link, which holds only the place and time.')}</p>
  </div>`;
}
export function openMeet(){
  if (!meet || meet.at < now()) { meet = fresh(); res.clear(); }
  pg = openPage('sub');
  pg.addEventListener('close', () => { pg = null; if (meet && !meet.dest) meet = null; });
  const p = pg;
  p.addEventListener('change', e => {
    if (!meet) return;      // 撳返回嗰下個輸入格先失焦，嗰陣已經收咗
    if (e.target.id === 'mtAt') { const v = fromLocalDT(e.target.value); if (isNaN(v) || v < now() || v === meet.at) return; meet.at = v; save(); calc(); }      // 未到嘅時間先用；揀完（失焦）再講
    if (e.target.dataset.n != null) { const f = meet.people[+e.target.dataset.n]; if (f) { f.name = e.target.value.trim() || f.name; save(); } setTimeout(draw, 0); }
  });
  p.addEventListener('focusout', e => { if (e.target.id !== 'mtAt') return; const v = fromLocalDT(e.target.value); if (isNaN(v) || v < now()) toast(L('揀一個未到嘅時間', 'Pick a time in the future')); setTimeout(() => { if (pg === p) draw(); }, 200); });
  p.addEventListener('click', e => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    const a = b.dataset.m, i = +b.dataset.i;
    const set = (x, y) => ({lat: y.lat, lng: y.lng, label: y.label, noDoor: !!y.noDoor});
    if (a === 'back') back();
    else if (a === 'dest') pickPlace(L('喺邊度等？', 'Where to meet?'), x => { meet.dest = set(0, x); save(); calc(); });
    else if (a === 'from') pickPlace(i ? L(`${meet.people[i - 1].name} 由邊度出發？`, `Where is ${meet.people[i - 1].name} starting from?`) : L('你由邊度出發？', 'Where are you starting from?'), x => { if (i) meet.people[i - 1].from = set(0, x); else meet.me = set(0, x); save(); calc(i); });
    else if (a === 'add') {
      if (meet.people.length >= 7) { toast(L('最多加 7 個朋友', 'Up to 7 friends')); return; }
      const n = meet.people.length + 1;
      pickPlace(L('朋友由邊度出發？', 'Where is your friend starting from?'), x => { meet.people.push({name: L(`朋友 ${n}`, `Friend ${n}`), from: set(0, x)}); save(); calc(meet.people.length); });
    }
    else if (a === 'del') { meet.people.splice(i, 1); save(); calc(); }
    else if (a === 'later') { meet.at = +b.dataset.t; save(); calc(); }
    else if (a === 'plan') { const f = {...meFrom(), here: !meet.me}, d = {...meet.dest}, at = meet.at; p.close(() => planTo(d, f, at)); }
    else if (a === 'end') { meet = null; store.del('meet'); res.clear(); token++; pushJob('meet', null); emit('meet'); p.close(() => toast(L('已取消約會', 'Meet-up cancelled'))); }
    else if (a === 'share') share();
  });
  calc();
}
function share(){
  const who = meet.people.map((f, i) => { const o = res.get(i + 1)?.o; return o ? L(`${f.name} ${hhmm(o.leaveT)} 出門`, `${f.name}: leave ${hhmm(o.leaveT)}`) : ''; }).filter(Boolean);
  const text = [L(`${friendlyDT(meet.at)} 喺 ${meet.dest.label} 等`, `Meet at ${meet.dest.label}, ${friendlyDT(meet.at)}`), ...who, L('你幾點要出門：', 'See when you should leave: ')].join('\n'), url = meetLink();
  if (navigator.share) navigator.share({text, url}).catch(() => {});
  else navigator.clipboard?.writeText(text + url).then(() => toast(L('已複製，貼去 WhatsApp 就得', 'Copied. Paste it into WhatsApp')), () => toast(L('複製唔到', 'Could not copy')));
}
