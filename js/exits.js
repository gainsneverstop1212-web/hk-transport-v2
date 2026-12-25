// 港住走 · 港鐵出口：落車行邊個出口最近，同埋用家自己記低嘅車廂位置
// 出口位置：OpenStreetMap（data/exits.json）。車廂冇公開資料，所以唔估，淨係用用家自己記低嘅
import {S, store, L, dist, stopLoc} from './core.js';

let X = {};
export const loadExits = () => fetch('data/exits.json').then(r => r.ok ? r.json() : {}).then(x => { X = x; }).catch(() => {});
export const allExits = () => Object.values(X).flat();
// 最近嗰個出口；目的地就係車站本身，或者遠過 1.5 公里就唔講。gps：p 係真實位置，就算好近車站中心都講得
export function exitNear(sta, p, gps){
  const l = X[sta], c = stopLoc(sta);
  if (!l || !c || p?.lat == null || (!gps && dist(c, p) < 60)) return null;
  let best = null;
  for (const [ref, lat, lng, zh, en] of l) { const d = dist({lat, lng}, p); if (!best || d < best.d) best = {ref, d, name: S.set.lang === 'en' ? en : zh}; }
  return best && best.d < 1500 ? best : null;
}
export const exitTxt = x => L(`${x.ref} 出口`, `Exit ${x.ref}`) + (x.name && x.name.length <= (S.set.lang === 'en' ? 28 : 12) ? L(`（${x.name}）`, ` (${x.name})`) : '');
// 第 i 程落車之後行邊個出口：去下一程嘅車站，或者去目的地。轉港鐵唔使出閘
export function legExit(legs, i, to){
  const l = legs[i], nx = legs[i + 1];
  if (l?.co !== 'mtr' || !l.alight || nx?.co === 'mtr') return null;
  return exitNear(l.alight, nx ? stopLoc(nx.board) : to);
}
/* ---------- 企邊個車廂：用家搭過一次，自己記低 ---------- */
export const SPOTS = () => [['f', L('車頭', 'Front')], ['m', L('中間', 'Middle')], ['b', L('車尾', 'Back')]];
// 同一個方向入站（用前一個站分）、同一個出口或者同一條轉車綫，先當係同一個位
function spotKey(legs, i, to){
  const l = legs[i], nx = legs[i + 1]; if (l?.co !== 'mtr' || !l.alight || !(l.aseq > 0)) return null;
  const r = S.DB.routeList[l.key], x = nx?.co === 'mtr' ? S.DB.routeList[nx.key]?.route : legExit(legs, i, to)?.ref;
  return r && x ? [r.route, r.stops.mtr[l.aseq - 1], l.alight, x].join('|') : null;
}
const all = () => store.get('carSpots', {}) || {};
export const spotOf = (legs, i, to) => { const k = spotKey(legs, i, to); return k ? {k, v: all()[k] || null} : null; };
export function saveSpot(k, v){ const a = all(); a[k] = v; store.set('carSpots', a); }
export function spotTxt(legs, i, to){
  const s = spotOf(legs, i, to), n = s && SPOTS().find(x => x[0] === s.v)?.[1]; if (!n) return '';
  const x = legExit(legs, i, to), nx = legs[i + 1];
  return x ? L(`企${n}：你記低過，落車最近 ${x.ref} 出口`, `Stand at the ${n.toLowerCase()}: you noted it’s closest to Exit ${x.ref}`) : nx ? L(`企${n}：你記低過，轉車最近`, `Stand at the ${n.toLowerCase()}: you noted it’s closest for the change`) : '';
}
export const MTR_FAST = 'https://www.mtr.com.hk/mtrmobile/en/transport/fast-exit';
