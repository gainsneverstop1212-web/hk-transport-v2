// 港住走 · 實時到站
import {RAIL_OPEN, busSibs, S, T, L, FERRY, nextDepartures, nextDepAfter, now, syncClock, setNightRail} from './core.js';

// hot：首頁答案要用嘅班次行先，其他（附近車站、消息）排後
let active = 0, hot = false; const queue = [], first = [];
// 斷路器：其他公司攞到、淨係呢間連續 6 次都攞唔到，即係佢部伺服器有事（或者暫時封咗我哋）。
// 停一陣先再問（20 秒，之後加倍，最多 2 分鐘），即刻用時間表頂住，唔使等，亦唔會越問越封。成部機冇網絡就唔算
const srcOf = u => (/citybus|etagmb|etabus|\/nlb|\/lrt|\/mtr/.exec(u) || [''])[0], down = new Map();
const srcFail = (u, t0) => { const k = srcOf(u); if (!k) return; const b = down.get(k) || {n: 0, hold: 0, till: 0}; b.n++; if (b.n >= 6 && S.lastOk > t0 - 15000 && Date.now() >= b.till) { b.hold = Math.min(120000, b.hold * 2 || 20000); b.till = Date.now() + b.hold; } down.set(k, b); };
const srcDown = u => (down.get(srcOf(u))?.till || 0) > Date.now();
if (typeof addEventListener === 'function') addEventListener('online', () => down.clear());
export function J(url, opt, tries = 2){
  if (srcDown(url)) return Promise.reject(new Error('down'));
  const pri = hot;
  return new Promise((res, rej) => {
    const attempt = left => {
      const run = () => {
        if (srcDown(url)) { const nx = first.shift() || queue.shift(); rej(new Error('down')); if (nx) nx(); return; }
        active++; const t0 = Date.now();
        const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 12000);
        fetch(url, {cache: 'no-store', signal: ctl.signal, ...opt})
          .then(r => { if (!r.ok) { const err = new Error(r.status); err.http = r.status; throw err; } S.online = true; S.lastOk = Date.now(); down.delete(srcOf(url)); return r.json(); })
          .then(res, e => {
            if (!navigator.onLine) S.online = false;
            // 政府 API 偶然 ERR_CONNECTION_CLOSED：非 4xx 錯誤自動重試 1 次，免得成條港鐵／巴士線消失
            if (!e.http || e.http >= 500 || e.http === 403 || e.http === 429) srcFail(url, t0);
            if (left > 1 && navigator.onLine && !srcDown(url) && !(e.http >= 400 && e.http < 500)) {
              setTimeout(() => attempt(left - 1), 350);
              return;
            }
            rej(e);
          })
          .finally(() => { clearTimeout(to); active--; const nx = first.shift() || (active < 8 && queue.shift()); if (nx) nx(); });
      };
      active < (pri ? 12 : 8) ? run() : (pri ? first : queue).push(run);
    };
    attempt(tries);
  });
}
export const cycle = () => new Map();
// 實時班次攞唔到：按時間表估之後兩班（tt 標記，畫面會寫明係估計），好過淨係得「攞唔到」
export function ttEst(srcs){
  const out = [];
  for (const s of srcs) { const r = S.DB.routeList[s.key]; if (!r || s.co === 'mtr' || s.co === 'lightRail') continue; let t = now(); for (let i = 0; i < 2; i++) { t = nextDepAfter(r, s.co, s.seq, t + (i ? 60000 : 0)); if (t == null || t - now() > 90 * 60000) break; out.push({t, rmk: '', sched: true, tt: true}); } }
  return out.sort((a, b) => a.t - b.t).filter((e, i, a) => !i || e.t - a[i - 1].t > 45000).slice(0, 2);
}
const lrCache = new WeakMap();
const lrAfter = (r, seq) => { let m = lrCache.get(r); if (!m) { m = {}; lrCache.set(r, m); } return m[seq] || (m[seq] = new Set((r.stops.lightRail || []).slice(seq + 1).map(id => S.DB.stopList[id]?.name.zh))); };
const once = (memo, k, f) => { if (!memo.has(k)) { hot = !!memo.hot; try { memo.set(k, f().catch(e => ({__err: e}))); } finally { hot = false; } } return memo.get(k); };
const isSched = s => /原定|預定|預計|scheduled/i.test(s || '');
const rmkOf = (zh, en) => (S.set.lang === 'en' ? en : zh) || zh || '';

// 九巴間中會回傳幾分鐘前嘅快取：舊過 90 秒就用新網址再攞一次
const kmbStop = (m, id) => once(m, 'kmb' + id, async () => {
  const u = `https://data.etabus.gov.hk/v1/transport/kmb/stop-eta/${id}`, d = await J(u), g = Date.parse(d.generated_timestamp);
  return now() - g > 90000 ? J(`${u}?t=${Math.floor(Date.now() / 60000)}`, null, 1).then(x => Date.parse(x.generated_timestamp) > g ? x : d, () => d) : d;
});
const gmbStop = (m, id) => once(m, 'gmb' + id, () => J(`https://data.etagmb.gov.hk/eta/stop/${id}`));
const mtrSta = (m, line, id) => once(m, `mtr${line}${id}`, () => J(`https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=${line}&sta=${id}&lang=${S.set.lang === 'en' ? 'EN' : 'TC'}`));
const lrtSta = (m, id) => once(m, 'lrt' + id, () => J(`https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule?station_id=${parseInt(String(id).slice(2), 10)}`));
const mtrBus = (m, route) => once(m, 'mb' + route, () => J('https://rt.data.gov.hk/v1/transport/mtr/bus/getSchedule', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({language: S.set.lang === 'en' ? 'en' : 'zh', routeName: route})}));

// 一條路線喺一個站嘅到站時間 → {list:[{t,rmk,sched,plat}], note, err}
// 凌晨 0:50 至 5:00：每條綫問一個站，睇下平時收咗車嘅時間仲有冇列車（平安夜、除夕等通宵行車）
// 要同一個方向最少兩班、尾嗰班過咗 1:35 先算；05:15 後嗰啲係第二朝頭班車，唔計
// 5:00 至 5:30：官方有列出嘅車就當有車（通宵尾幾班或者頭班車），時間照跟官方，費事中間半個鐘當港鐵冇開
const NIGHT_STA = {ISL: 'ADM', TWL: 'MOK', KTL: 'KWT', TKL: 'TKO', EAL: 'SHT', TML: 'KSR', TCL: 'TSY', SIL: 'OCP', AEL: 'TSY', DRL: 'SUN'}, NIGHT_LRT = ['LR295', 'LR600', 'LR430', 'LR1'];
let nightAt = 0, nightJob = null;
export function nightRailCheck(wait = 4000){
  const day = Math.floor((now() + 288e5) / 864e5) * 864e5 - 288e5, m = (now() - day) / 60000;
  if (m < 50 || m >= RAIL_OPEN) return Promise.resolve();
  if (!nightJob && now() - nightAt > 5 * 60000) {
    const late = t => t > day + 95 * 60000, ok = t => t != null && t > now() - 60000 && (m >= 300 || t < day + 315 * 60000) && t - now() < 60 * 60000, memo = cycle(), on = new Set(); let good = 0;
    memo.hot = true;
    nightJob = Promise.all([
      // 過咗 2 點平時一定冇車：見到一班已經夠證明（深夜班次疏，官方成日得一班）
      ...Object.entries(NIGHT_STA).map(async ([ln, id]) => {
        const d = await mtrSta(memo, ln, id); if (d.__err || !d.data) return; good++;
        for (const dir of ['UP', 'DOWN']) { const ts = (d.data[`${ln}-${id}`]?.[dir] || []).map(e => T(e.time)).filter(ok); if ((ts.length > 1 || m >= 120) && ts.some(late)) on.add('mtr' + ln); }
      }),
      ...NIGHT_LRT.map(async id => {
        const d = await lrtSta(memo, id); if (d.__err) return; good++;
        for (const p of d.platform_list || []) for (const e of p.route_list || []) { const n = parseInt(e.time_en, 10); if (isFinite(n) && !(e.stop && e.stop !== 0) && late(now() + n * 60000) && ok(now() + n * 60000)) on.add('lightRail' + String(e.route_no).replace('*', '')); }
      })
    ]).then(() => { if (good) { setNightRail(on); nightAt = now(); } }).catch(() => {}).finally(() => { nightJob = null; });
  }
  return nightJob ? Promise.race([nightJob, new Promise(f => setTimeout(f, wait))]) : Promise.resolve();
}
// aseq：落車站。有啲車中途就到總站（例如只到調景嶺、上水），去唔到落車站嗰啲唔計
export async function etaFor(memo, co, r, stopId, seq, aseq){
  const out = {list: [], note: '', err: false}, bound = r.bound?.[co] || '';
  const add = (t, rmk = '', x = {}) => { if (t != null) out.list.push({t, rmk, sched: x.sched ?? isSched(rmk), ...x}); else if (rmk && !out.note) out.note = rmk; };
  try {
    if (co === 'kmb') {
      const d = await kmbStop(memo, stopId); if (d.__err) throw d.__err; if (d.generated_timestamp) syncClock(d.generated_timestamp);
      const types = new Set([r, ...busSibs(r, co, stopId, aseq != null ? r.stops[co][aseq] : null)].map(x => String(x.serviceType)));      // 同方向、一樣到你落車站嘅其他班次類別都搭得
      for (const e of d.data || []) if (e.route === r.route && bound.includes(e.dir) && types.has(String(e.service_type))) add(T(e.eta), rmkOf(e.rmk_tc, e.rmk_en));
    } else if (co === 'ctb') {
      const d = await once(memo, `ctb${stopId}/${r.route}`, () => J(`https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/${stopId}/${encodeURIComponent(r.route)}`)); if (d.__err) throw d.__err;
      for (const e of d.data || []) if (bound.includes(e.dir)) add(T(e.eta), rmkOf(e.rmk_tc, e.rmk_en));
    } else if (co === 'gmb') {
      const d = await gmbStop(memo, stopId); if (d.__err) throw d.__err;
      const rs = bound === 'I' ? 2 : 1;
      for (const e of d.data || []) if (String(e.route_id) === String(r.gtfsId) && e.route_seq === rs && e.stop_seq === seq + 1) {
        if (!e.enabled) { out.note = rmkOf(e.description_tc, e.description_en) || L('暫停服務', 'Suspended'); continue; }
        for (const x of e.eta || []) add(T(x.timestamp), rmkOf(x.remarks_tc, x.remarks_en));
      }
    } else if (co === 'nlb') {
      const d = await once(memo, `nlb${r.nlbId}/${stopId}`, () => J(`https://rt.data.gov.hk/v2/transport/nlb/stop.php?action=estimatedArrivals&routeId=${r.nlbId}&stopId=${stopId}&language=${S.set.lang === 'en' ? 'en' : 'zh'}`)); if (d.__err) throw d.__err;
      for (const e of d.estimatedArrivals || []) add(T(e.estimatedArrivalTime), e.departed === '1' ? L('已開出', 'Departed') : '', {sched: e.noGPS === '1'});
      if (!out.list.length && d.message) out.note = d.message;
    } else if (co === 'lrtfeeder') {
      const d = await mtrBus(memo, r.route); if (d.__err) throw d.__err;
      const b = (d.busStop || []).find(x => x.busStopId === stopId);
      for (const x of (b && b.bus) || []) {
        const sec = Number(x.arrivalTimeInSecond) > 0 ? Number(x.arrivalTimeInSecond) : Number(x.departureTimeInSecond);
        if (isFinite(sec)) add(now() + sec * 1000, x.busRemark || '', {sched: String(x.isScheduled) === '1'});
      }
      if (!b && d.routeStatusRemarkTitle) out.note = d.routeStatusRemarkTitle;
    } else if (co === 'mtr') {
      const d = await mtrSta(memo, r.route, stopId); if (d.__err) throw d.__err;
      const v = d.data?.[`${r.route}-${stopId}`] || {}, after = new Set((r.stops.mtr || []).slice(aseq ?? seq + 1));
      for (const e of v[bound.startsWith('U') ? 'UP' : 'DOWN'] || []) if (after.has(e.dest)) add(T(e.time), '', {plat: e.plat, dest: e.dest, sched: false});
      if (!out.list.length && d.isdelay === 'Y') out.note = L('列車服務延誤', 'Train service delayed');
    } else if (co === 'lightRail') {
      const d = await lrtSta(memo, stopId); if (d.__err) throw d.__err;
      for (const p of d.platform_list || []) for (const e of p.route_list || []) {
        if (e.stop && e.stop !== 0) continue;
        if (String(e.route_no).replace('*', '') !== String(r.route).replace('*', '')) continue;
        if (!(e.dest_ch === r.dest.zh || /circular/i.test(e.dest_en || '') || lrAfter(r, aseq != null ? aseq - 1 : seq).has(e.dest_ch))) continue;
        const te = String(e.time_en || ''), m = /arriv|depart|^-$/i.test(te) ? 0 : parseInt(te, 10);
        if (isFinite(m)) add(now() + m * 60000, '', {plat: p.platform_id, sched: false});
      }
    } else if (FERRY.has(co) || co === 'tram') {
      for (const t of nextDepartures(r, co, seq)) add(t, L('時間表', 'Timetable'), {sched: true});
      if (!out.list.length) out.note = co === 'tram' ? L('今日冇班次', 'No more trams today') : L('今日冇班次', 'No more sailings today');
    }
  } catch (e) { out.err = true; }
  out.list.sort((a, b) => a.t - b.t);
  out.list = out.list.filter((e, i, a) => !i || e.t - a[i - 1].t > 45000);
  return out;
}

// 港鐵站：按實際目的地分組（附近頁用）
export async function mtrBoard(memo, stopId, lines){
  const rows = [];
  for (const ln of lines) {
    const d = await mtrSta(memo, ln, stopId);
    if (d.__err || !d.data) { rows.push({kind: 'mtr', key: `mtr:${ln}:${stopId}`, line: ln, sta: stopId, dest: null, etas: [], err: true}); continue; }
    const v = d.data[`${ln}-${stopId}`] || {}; let any = false;
    for (const dir of ['UP', 'DOWN']) {
      const by = new Map();
      for (const e of v[dir] || []) {
        if (!by.has(e.dest)) by.set(e.dest, {kind: 'mtr', key: `mtr:${ln}:${stopId}:${dir}:${e.dest}`, line: ln, sta: stopId, dir, dest: e.dest, plat: e.plat, etas: []});
        by.get(e.dest).etas.push({t: T(e.time), rmk: '', sched: false});
      }
      for (const x of by.values()) { rows.push(x); any = true; }
    }
    if (!any) rows.push({kind: 'mtr', key: `mtr:${ln}:${stopId}`, line: ln, sta: stopId, dest: null, etas: [], note: d.isdelay === 'Y' ? L('列車服務延誤', 'Delayed') : L('暫無班次', 'No trains')});
  }
  return rows;
}
// 輕鐵站：按路線 + 目的地分組
export async function lrtBoard(memo, stopId){
  const d = await lrtSta(memo, stopId);
  if (d.__err) return [{kind: 'lrt', key: 'lrt:' + stopId, route: '', dest: null, etas: [], err: true}];
  const pl = d.platform_list || [];
  if (!pl.length || pl.every(p => p.end_service_status)) return [{kind: 'lrt', key: 'lrt:' + stopId, route: '', dest: null, etas: [], note: L('今日服務已結束', 'Service ended for today')}];
  const m = new Map();
  for (const p of pl) for (const e of p.route_list || []) {
    if (e.stop && e.stop !== 0) continue;
    const k = `lrt:${stopId}:${e.route_no}:${e.dest_ch}`;
    if (!m.has(k)) m.set(k, {kind: 'lrt', key: k, route: e.route_no, dest: {zh: e.dest_ch, en: e.dest_en}, plat: p.platform_id, etas: []});
    const te = String(e.time_en || ''), mm = /arriv|depart|^-$/i.test(te) ? 0 : parseInt(te, 10);
    if (isFinite(mm)) m.get(k).etas.push({t: now() + mm * 60000, rmk: e.train_length ? L(`${e.train_length} 卡`, `${e.train_length}-car`) : '', sched: false});
  }
  return [...m.values()];
}
