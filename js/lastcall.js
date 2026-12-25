// 港住走 · 散水時間：一班人喺出面，逐個計今晚最遲幾點要走先有車返屋企
// 冇伺服器：朋友住邊只會存喺你部機，分享嘅連結只有聚會地點
import {inText, S, $, esc, store, L, hhmm, now, dist, inHK, icon, toast, tilesFor, setFlaps, routeLabel} from './core.js';
import {openPage, back, on, emit, places} from './ui.js';
import {lastTonight, nightOf, planTo} from './plan.js';
import {pickPlace} from './saved.js';
import {saveIcs} from './ics.js';

const PUBLIC = 'https://rushing-hk-82c6e.web.app/', OFFICIAL = 'https://www.mtr.com.hk/ch/customer/services/train_service_index.html';
// 港鐵通常會加開夜車嘅日子（官方每年公布，唔會喺資料入面）
const SPECIAL = ['12-24', '12-31', '2027-02-05', '2027-09-15'];
let out = store.get('lastcall', null), pg = null, res = new Map(), token = 0, tick = null;
const fresh = () => ({place: null, me: null, people: [], night: nightOf()});
const tidy = () => { if (!out || !Array.isArray(out.people)) out = fresh(); if (out.night !== nightOf()) out = {...out, place: null, night: nightOf()}; };   // 第二晚：朋友留低，地點重新揀
const save = () => store.set('lastcall', out);
const pt = (p, label) => ({lat: p.lat, lng: p.lng, label: label || p.label, noDoor: true});
const venue = () => out.place || (S.here ? pt(S.here, S.here.mode === 'manual' ? S.here.label : L('你嘅位置', 'Your location')) : null);
const homeOf = () => out.me || (places.home ? pt(places.home, L('屋企', 'Home')) : null);
const rows = () => [{me: true, name: L('你', 'You'), to: homeOf()}, ...out.people];
const minsTo = t => Math.round((t - now()) / 60000);

function link(){
  const v = venue(), p = new URLSearchParams({la: v.lat.toFixed(4), ln: v.lng.toFixed(4), to: v.label});
  const base = /^https?:$/.test(location.protocol) && !/^(localhost|127\.)/.test(location.hostname) ? location.href : PUBLIC;
  return new URL('./', base).href.split('#')[0] + '#last=' + encodeURIComponent(p.toString());
}
export function initLast(){
  const open = () => {
    if (!location.hash.startsWith('#last=')) return;
    let v = null;
    try { const p = new URLSearchParams(decodeURIComponent(location.hash.slice(6))), d = {lat: +p.get('la'), lng: +p.get('ln'), label: String(p.get('to') || '').slice(0, 60)}; if (d.label && inHK(d)) v = d; } catch {}
    history.replaceState(history.state, '', location.pathname + location.search);
    if (!v) { toast(L('呢條連結有問題，請朋友再分享一次', 'This link is broken. Ask for a new one'), 4500); return; }
    tidy(); out.place = pt(v); save(); res.clear();
    if (!pg) openLast(); else calc();
  };
  window.addEventListener('hashchange', open);
  on('here', () => { if (pg && !out.place && !res.size) calc(); });
  open();
}
async function calc(only){
  const v = venue(), my = only == null ? ++token : token, list = rows();
  if (only == null) res.clear();
  const todo = v ? list.map((r, i) => i).filter(i => (only == null || i === only) && list[i].to) : [];
  for (const i of todo) res.set(i, {busy: true});
  draw();
  for (const i of todo) {
    let x; try { x = await lastTonight(v, list[i].to); } catch { x = {err: true}; }
    if (my !== token || !out) return;
    res.set(i, x); draw();
  }
}
const via = o => o.legs.map(l => tilesFor(S.DB.routeList[l.key])).join('<span class="lc-sep" aria-hidden="true">›</span>');
const names = o => o.legs.map(l => routeLabel(S.DB.routeList[l.key])).join(L(' 轉 ', ' then '));
function rowHtml(r, i){
  const x = res.get(i); let right = '', sub = '';
  if (x?.busy) right = `<small>${L('計緊…', 'Working…')}</small>`;
  else if (x?.err) right = `<small class="late">${L('計唔到', 'Failed')}</small>`;
  else if (x?.walk) right = `<small>${L(`行得返，約 ${x.walk} 分鐘`, `Walkable, ~${x.walk} min`)}</small>`;
  else if (x) {
    const gone = x.t && x.t <= now(), past = !x.t || gone, after = x.night ? (past ? L(`有通宵車 ${names(x.night)}`, `Overnight service: ${names(x.night)}`) : L(`之後有通宵車 ${names(x.night)}`, `After that, overnight service: ${names(x.night)}`)) : past ? L('搵唔到通宵車', 'No night bus found') : L('之後搵唔到通宵車', 'No night bus found after that');
    if (x.t && !gone) { right = `<b>${hhmm(x.t)}</b><small>${L('前走', 'latest')}</small>`; sub = `<div class="mt-v">${via(x.o)}</div>`; }
    else right = `<small class="late">${L('穩陣時間已過', 'Safe time has passed')}</small>`;
    sub += `<p class="lst-n">${after}</p>`;
  }
  return `<li><div class="mt-h">${r.me ? `<b class="mt-n">${r.name}</b>` : `<input class="mt-n" data-n="${i - 1}" maxlength="12" autocomplete="off" value="${esc(r.name)}" aria-label="${L('朋友個名', 'Friend’s name')}">`}<span class="mt-r">${right}</span></div>
    <div class="mt-f"><button class="lk" type="button" data-l="to" data-i="${i}">${r.to ? L('返 ', 'To ') + esc(r.to.label) : L('住邊？', 'Where do you live?')}${icon.chev}</button>${r.me ? '' : `<button class="round" type="button" data-l="del" data-i="${i - 1}" aria-label="${esc(L('刪除 ', 'Remove ') + r.name)}">${icon.x}</button>`}</div>${sub}</li>`;
}
const ahead = () => rows().map((r, i) => ({r, i, x: res.get(i)})).filter(y => y.x?.t > now()).sort((a, b) => a.x.t - b.x.t);
function draw(){
  if (!pg) return;
  const ae = document.activeElement; if (ae?.dataset?.n != null && pg.contains(ae)) return;       // 打緊名就唔好重畫
  const v = venue(), first = ahead()[0], solo = !out.people.length, busy = [...res.values()].some(x => x.busy), d = new Date(nightOf() - 36e5 + 288e5).toISOString();
  const head = first ? `<p class="lbl">${solo ? L('你最遲要走', 'Leave by') : L(`${esc(first.r.name)}最早要走`, `First to leave: ${esc(first.r.name)}`)}</p>
      <h1 class="lst-t"><span class="sr">${hhmm(first.x.t)}</span><span class="flaps" aria-hidden="true" id="lcT"></span></h1><p class="lst-s">${minsTo(first.x.t) >= 360 ? L('今晚計，仲有大把時間', 'For tonight. Plenty of time left') : minsTo(first.x.t) < 60 ? L(`仲有 ${Math.max(0, minsTo(first.x.t))} 分鐘`, `${Math.max(0, minsTo(first.x.t))} min left`) : L(`仲可以坐 ${Math.floor(minsTo(first.x.t) / 60)} 小時 ${minsTo(first.x.t) % 60} 分鐘`, `${Math.floor(minsTo(first.x.t) / 60)} h ${minsTo(first.x.t) % 60} min left`)}</p>`
    : `<h1 class="mt-t">${busy ? L('計緊幾點要走…', 'Working it out…') : L('今晚幾點要走？', 'When must you leave?')}</h1>`;
  pg.innerHTML = `<header class="pg-h stuck"><button class="round" data-l="back" type="button" aria-label="${L('返回', 'Back')}">${icon.back}</button><b>${L('散水時間', 'Last call')}</b></header>
  <div class="wrap narrow">${head}
    <div class="mt-c"><button class="btn-d" type="button" data-l="place">${icon.pin}<span>${v ? L('喺 ', 'At ') + esc(inText(v.label)) : L('你哋喺邊度？', 'Where are you?')}</span></button></div>
    ${SPECIAL.includes(d.slice(5, 10)) || SPECIAL.includes(d.slice(0, 10)) ? `<p class="wx wx-amber"><span>${L('今晚港鐵可能加開夜車，以官方公布為準。', 'The MTR may run extra late trains tonight. Check the official notice.')}</span></p>` : ''}
    <section class="card"><ul class="mt-l">${rows().map(rowHtml).join('')}</ul><button class="btn-d sm" type="button" data-l="add">${L('加朋友', 'Add a friend')}</button></section>
    ${v ? `<button class="btn-y big" type="button" data-l="share">${icon.share}<span>${L('分享俾朋友', 'Share')}</span></button>` : ''}
    ${first ? `<div class="trip-links"><button class="lk" type="button" data-l="cal">${L('加入行事曆提醒', 'Add calendar alarm')}${icon.chev}</button>${homeOf() ? `<button class="lk" type="button" data-l="go">${L('而家返屋企', 'Go home now')}${icon.chev}</button>` : ''}</div>` : ''}
    <p class="hint">${L('呢個係穩陣時間，唔係真正尾班：港鐵以零時做截止（羅湖、落馬洲更早），實際可能更遲；巴士按時間表。走之前睇清楚官方尾班車。', 'This is a safe time, not the exact last service: MTR rides are cut off at midnight (earlier for Lo Wu and Lok Ma Chau) and may run later; buses follow the timetable. Check the official last train.')} <a href="${OFFICIAL}" target="_blank" rel="noopener">${L('港鐵服務時間', 'MTR service hours')}</a></p>
    <p class="hint">${L('朋友住邊只會存喺你部機；分享連結只有聚會地點。', 'Your friends’ areas stay on this phone; the link holds only the venue.')}</p>
  </div>`;
  if (first) setFlaps($('lcT'), hhmm(first.x.t));
}
export function openLast(){
  tidy(); pg = openPage('sub'); clearInterval(tick);
  tick = setInterval(() => { if (!document.hidden) draw(); }, 30000);
  pg.addEventListener('close', () => { pg = null; clearInterval(tick); });
  const p = pg;
  p.addEventListener('change', e => { if (e.target.dataset.n == null) return; const f = out.people[+e.target.dataset.n]; if (f) { f.name = e.target.value.trim() || f.name; save(); } setTimeout(draw, 0); });
  p.addEventListener('click', e => {
    const b = e.target.closest('[data-l]'); if (!b) return;
    const a = b.dataset.l, i = +b.dataset.i;
    if (a === 'back') back();
    else if (a === 'place') pickPlace(L('你哋喺邊度？', 'Where are you?'), x => { out.place = pt(x); save(); calc(); });
    else if (a === 'to') pickPlace(i ? L(`${out.people[i - 1].name} 住邊？大約就得`, `Where does ${out.people[i - 1].name} live? Roughly is fine`) : L('你住邊？', 'Where do you live?'), x => { if (i) out.people[i - 1].to = pt(x); else out.me = pt(x); save(); calc(i); });
    else if (a === 'add') {
      if (out.people.length >= 9) { toast(L('最多加 9 個朋友', 'Up to 9 friends')); return; }
      const n = out.people.length + 1;
      pickPlace(L('朋友住邊？大約就得', 'Where does your friend live? Roughly is fine'), x => { out.people.push({name: L(`朋友 ${n}`, `Friend ${n}`), to: pt(x)}); save(); calc(out.people.length); });
    }
    else if (a === 'del') { out.people.splice(i, 1); save(); calc(); }
    else if (a === 'go') { const v = venue(), h = homeOf(), here = !out.place; p.close(() => planTo({...h}, {...v, here})); }
    else if (a === 'cal') {
      const list = ahead();
      saveIcs(list.map(y => ({start: Math.max(now() + 60000, y.x.t - 10 * 60000), end: y.x.t, title: L(`港住走：${y.r.name} ${hhmm(y.x.t)} 前要走`, `Rushing HK: ${y.r.name} must leave by ${hhmm(y.x.t)}`), desc: L(`搭 ${names(y.x.o)} 返 ${y.r.to.label}`, `${names(y.x.o)} to ${y.r.to.label}`)})), 'hkgo-last.ics');
      toast(L('打開檔案就可以加入行事曆，走之前 10 分鐘會響', 'Open the file to add it. It rings 10 min before'), 5000);
    }
    else if (a === 'share') share();
  });
  calc();
}
function share(){
  const v = venue(), who = ahead().map(y => L(`${y.r.me ? '我' : y.r.name} ${hhmm(y.x.t)} 前走`, `${y.r.me ? 'Me' : y.r.name}: leave by ${hhmm(y.x.t)}`));
  const text = [L(`散水時間（${v.label}）`, `Last call at ${v.label}`), ...who, L('你幾點要走：', 'When must you leave: ')].join('\n'), url = link();
  if (navigator.share) navigator.share({text, url}).catch(() => {});
  else navigator.clipboard?.writeText(text + url).then(() => toast(L('已複製，貼去 WhatsApp 就得', 'Copied. Paste it into WhatsApp')), () => toast(L('複製唔到', 'Could not copy')));
}
