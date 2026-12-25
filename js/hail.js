// 港住走 · 開唔到口？部手機幫你講：小巴嗌落車、俾的士司機睇目的地
import {S, $, esc, L, stopName, stopsWithin, dist, icon, toast} from './core.js';
import {openPage, back, placeList} from './ui.js';

// 一定要用廣東話讀，唔跟介面語言
let voices = null;
function yell(text){
  if (!('speechSynthesis' in window)) { toast(L('呢部機讀唔到，俾司機睇字啦', 'This device can’t speak. Show the driver the text'), 4000); return; }
  voices = speechSynthesis.getVoices(); speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text), v = voices.find(x => /^(zh|yue)[-_]HK/i.test(x.lang) || /^yue/i.test(x.lang));
  u.lang = 'zh-HK'; if (v) u.voice = v; u.rate = .95; u.volume = 1; speechSynthesis.speak(u);
  if (voices.length && !v) toast(L('部機未裝廣東話聲，讀出嚟可能唔似', 'No Cantonese voice on this phone, so it may sound off'), 5000);
}
const short = id => (S.DB.stopList[id]?.name.zh || '').split(/[,，(（]/)[0].trim();
const JP = {'前面有落，唔該！': 'cin4 min6 jau5 lok6, m4 goi1!', '轉彎有落，唔該！': 'zyun3 waan1 jau5 lok6, m4 goi1!', '燈位有落，唔該！': 'dang1 wai2 jau5 lok6, m4 goi1!'};
export function openHail(stopId){
  const n = stopId ? short(stopId) : '', list = [...(n ? [`${n}有落，唔該！`] : []), ...Object.keys(JP)]; let i = 0;
  const p = openPage('sub hail');
  const draw = () => { p.innerHTML = `<header class="pg-h stuck"><button class="round" data-y="back" type="button" aria-label="${L('返回', 'Back')}">${icon.back}</button><b>${L('幫我嗌落車', 'Call my stop')}</b></header>
    <div class="wrap narrow"><h1 class="hail-t" lang="zh-HK">${esc(list[i])}</h1>${S.set.lang === 'en' ? `<p class="lead">${JP[list[i]] ? JP[list[i]] + '<br>' : ''}“${i === 0 && n ? 'Getting off at ' + esc(stopName(stopId)) : ['Getting off just ahead', 'Getting off after the turn', 'Getting off at the lights'][n ? i - 1 : i]}, please!”</p>` : ''}
    <button class="btn-y big" type="button" data-y="say">${icon.speak}<span>${L('大聲嗌', 'Say it out loud')}</span></button>
    <section class="card">${list.map((t, k) => `<button class="tool-r" type="button" data-y="pick" data-i="${k}" aria-pressed="${k === i}"><span class="plc-t"><b lang="zh-HK">${esc(t)}</b></span>${icon.speak}</button>`).join('')}</section>
    <p class="hint">${L('早一個街口撳，記得開大聲。司機聽唔到就俾佢睇呢版。', 'Press it a block early with the volume up, or show the driver this screen.')}</p></div>`; };
  p.addEventListener('click', e => { const b = e.target.closest('[data-y]'); if (!b) return; const a = b.dataset.y; if (a === 'back') back(); else if (a === 'pick') { i = +b.dataset.i; draw(); yell(list[i]); } else yell(list[i]); });
  if ('speechSynthesis' in window) speechSynthesis.getVoices();
  draw();
}

/* ---------- 的士：官方收費表（運輸署，2024 年 7 月 14 日起生效），距離由直線估 ---------- */
const FARE = {red: {name: ['市區的士', 'Urban taxi'], flag: 29, a: 2.1, to: 102.5, b: 1.4}, green: {name: ['新界的士', 'New Territories taxi'], flag: 25.5, a: 1.9, to: 82.5, b: 1.4}, blue: {name: ['大嶼山的士', 'Lantau taxi'], flag: 24, a: 1.9, to: 195, b: 1.6}};
const meter = (f, km) => { let x = f.flag; for (let n = Math.ceil(Math.max(0, km - 2) / .2 - 1e-9); n > 0; n--) x += x < f.to ? f.a : f.b; return x; };
// 冇的士去到嘅離島
const NO = [[22.207, 114.03, 2600], [22.286, 114.039, 1300], [22.215, 114.128, 3300], [22.253, 114.029, 1300], [22.167, 114.26, 1500], [22.253, 114.29, 1300], [22.471, 114.361, 1500], [22.545, 114.43, 2000], [22.372, 114.297, 900], [22.522, 114.32, 900], [22.367, 113.99, 0]];
const isl = p => p.lng > 114.1 && (p.lat < 22.2925 || (p.lat < 22.297 && p.lng > 114.185 && p.lng < 114.215));
const lan = p => p.lng < 114.045 && p.lat < 22.335;
const nt = p => p.lat > 22.42 || (p.lng < 114.07 && p.lat > 22.35);
export function taxi(a, b){
  if (!a || !b) return null;
  if ([a, b].some(p => NO.some(([lat, lng, r]) => r && dist(p, {lat, lng}) < r))) return null;
  const d = dist(a, b) / 1000; if (d < 1 || d > 45) return null;
  const cross = isl(a) !== isl(b), k = lan(a) && lan(b) ? 'blue' : nt(a) && nt(b) ? 'green' : 'red', f = FARE[k];
  const lo = meter(f, d * 1.25 + (cross ? 1.5 : 0)) + (cross ? 25 : 0), hi = meter(f, d * 1.5 + (cross ? 2.5 : .4)) * 1.05 + (cross ? 50 : 0), r5 = x => Math.round(x / 5) * 5;
  return {lo: r5(lo), hi: Math.max(r5(lo) + 5, r5(hi)), k, name: L(...f.name), cross};
}
export const taxiRow = (a, b) => { const x = taxi(a, b); return x ? `<button class="tool-r taxi" type="button" data-taxi><span class="plc-t"><b>${L(`的士約 $${x.lo}–${x.hi}`, `Taxi ~$${x.lo}–${x.hi}`)}</b><small>${L('粗略估計，撳入去可以俾司機睇目的地', 'Rough estimate. Tap for a card to show the driver')}</small></span>${icon.chev}</button>` : ''; };
export function openTaxi(a, b){
  const x = taxi(a, b); if (!x) return;
  // 司機要睇中文：地點冇中文名就用最近車站
  // 「屋企」「公司」司機唔會知係邊：換返你儲低嗰個地址
  const mine = placeList().find(x => dist(x[2], b) < 60), lb = [b.label, mine?.[2].label].find(t => t && t !== mine?.[1] && !/^(屋企|公司|學校|公司／學校|我嘅位置|你嘅位置|而家位置|地圖位置|揀咗嘅位置)$/.test(t)) || '';
  const near = stopsWithin(b, 400)[0], zh = /[\u4e00-\u9fff]/.test(lb) ? lb : '', ns = near ? short(near.id) : '';
  const main = zh || ns || lb || b.label, sub = zh && ns && !zh.includes(ns) ? `近${ns}` : '';
  const p = openPage('sub hail');
  p.innerHTML = `<header class="pg-h stuck"><button class="round" data-y="back" type="button" aria-label="${L('返回', 'Back')}">${icon.back}</button><b>${L('俾司機睇', 'Show the driver')}</b></header>
    <div class="wrap narrow"><p class="lbl" lang="zh-HK">司機，唔該去</p><h1 class="hail-t" lang="zh-HK">${esc(main)}</h1>${sub ? `<p class="lead" lang="zh-HK">${esc(sub)}</p>` : ''}${S.set.lang === 'en' ? `<p class="lead">${esc(b.label || '')}</p>` : ''}
    <button class="btn-y big" type="button" data-y="say">${icon.speak}<span>${L('讀俾司機聽', 'Say it to the driver')}</span></button>
    <section class="card"><p class="lbl">${esc(x.name)}</p><p class="rp-big">$${x.lo}–${x.hi}</p><p class="hint">${x.cross ? L('已計過海隧道費 $25 至 $50（冇回程費就平 $25）。', 'Includes the $25–50 harbour tunnel charge ($25 less without the return toll).') + ' ' : ''}${L('用直線距離估，未計塞車、行李同其他隧道費，以咪錶為準。收費按', 'Estimated from straight-line distance, before traffic, luggage and other tolls. The meter decides. Rates from the ')}<a href="https://www.td.gov.hk/tc/transport_in_hong_kong/public_transport/taxi/taxi_fare_of_hong_kong/index.html" target="_blank" rel="noopener">${L('運輸署收費表', 'Transport Department')}</a>${L('。', '.')}</p></section></div>`;
  p.addEventListener('click', e => { const q = e.target.closest('[data-y]'); if (!q) return; if (q.dataset.y === 'back') back(); else yell(`司機，唔該去${main}${sub ? '，' + sub : ''}`); });
}
