// 港住走 · 背景通知（熄咗 app 都收到）：出門時間、約會同你常用路線出事
// 開咗先會將通知地址、路線名同提示時間交俾通知伺服器；唔會送出你嘅位置
import {S, store, L, lineName, saveSettings} from './core.js';
import {on} from './ui.js';
import {PUSH_URL, PUSH_KEY} from './push-config.js';

const base = () => window.HKGO_PUSH?.url || PUSH_URL, key = () => window.HKGO_PUSH?.key || PUSH_KEY;
export const pushAvail = () => !!base() && !window.HKGO_BUNDLED && 'serviceWorker' in navigator && 'PushManager' in window;
export const pushOn = () => pushAvail() && store.get('pushOn', false) === true;
let jobs = store.get('pushJobs', {}) || {}, linesOf = () => [], timer = null, last = '';
const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const post = (path, body) => fetch(base() + path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}).then(r => { if (!r.ok) throw new Error(r.status); });

export function initPush(lines){
  linesOf = lines;
  for (const e of ['favs', 'places', 'tripstart']) on(e, () => queue());
  if (pushOn()) queue(3000);
}
function queue(ms = 1500){ if (!pushOn()) return; clearTimeout(timer); timer = setTimeout(() => sync().catch(() => { timer = setTimeout(() => sync().catch(() => {}), 30000); }), ms); }
async function sync(){
  const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
  if (!sub) { store.set('pushOn', false); return; }              // 用家喺系統設定熄咗
  for (const k in jobs) if (jobs[k].at < Date.now() + S.skew - 60000) delete jobs[k];
  const state = {lang: S.set.lang === 'en' ? 'en' : 'zh', lines: linesOf().slice(0, 12), jobs: Object.entries(jobs).map(([k, j]) => ({k, ...j}))};
  const sig = JSON.stringify(state);
  if (sig === last) return;
  await post('/v1/state', {sub: sub.toJSON(), ...state}); last = sig;
}
// 每種提示只留最新一個；同之前差唔夠 1 分鐘就唔使再傳
export function pushJob(k, job){
  if (!job) { if (!jobs[k]) return; delete jobs[k]; }
  else { const o = jobs[k]; if (o && Math.abs(o.at - job.at) < 60000 && o.title === job.title) return; jobs[k] = job; }
  store.set('pushJobs', jobs); queue();
}
export async function pushEnable(){
  if (await Notification.requestPermission() !== 'granted') return 'denied';
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: b64(key())});
  store.set('pushOn', true); last = '';
  try { await sync(); } catch (e) { store.set('pushOn', false); await sub.unsubscribe().catch(() => {}); throw e; }
  return 'ok';
}
export async function pushDisable(){
  clearTimeout(timer); store.set('pushOn', false); last = '';
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!sub) return;
  await post('/v1/off', {endpoint: sub.endpoint}).catch(() => {});       // 通知地址一失效，伺服器下次發送都會自己刪走
  await sub.unsubscribe();
}
