// 港住走 · 大屏班次牌：舊手機、平板擺喺門口，一眼睇晒附近嘅車幾時到（似以前機場嗰種翻牌）
import {S, $, esc, L, hhmm, now, mins, setFlaps, stopName, lineTiles, lrtTiles, tilesFor, nm, icon} from './core.js';
import {openPage, back} from './ui.js';
import {wallRows} from './nearby.js';

export function openWall(){
  const p = openPage('wall'); let rows = [], lock = null, dead = false, sig = '', at = 0, busy = false;
  p.innerHTML = `<div class="wl-h"><button class="round" type="button" data-w="back" aria-label="${L('返回', 'Back')}">${icon.back}</button><b id="wlP"></b><span class="flaps" id="wlC"></span></div><div class="wl-b" id="wlB"></div><p class="wl-f" id="wlF"></p>`;
  p.onclick = e => { if (e.target.closest('[data-w]')) back(); };
  const cap = () => Math.max(3, Math.floor((innerHeight - 150) / Math.max(64, Math.min(innerWidth * .12, innerHeight * .13, 110))));
  const paint = () => {
    setFlaps($('wlC'), hhmm(now()));
    const list = rows.map(r => ({...r, etas: r.etas.filter(e => mins(e.t) >= 0)})).filter(r => r.etas.length).sort((a, b) => a.etas[0].t - b.etas[0].t).slice(0, cap()), k = list.map(r => r.id).join('|') + innerWidth + innerHeight;
    $('wlP').textContent = S.here ? (S.here.mode === 'gps' ? L('附近車站', 'Nearby') : S.here.label) : '';
    if (k !== sig) { sig = k; $('wlB').innerHTML = list.map(r => `<div class="wl-r">${r.kind === 'mtr' ? lineTiles(r.line) : r.kind === 'lrt' ? lrtTiles(r.route) : tilesFor(S.DB.routeList[r.key])}<div class="wl-d"><b>${esc(r.kind === 'mtr' ? stopName(r.dest) : nm(r.dest))}</b><small>${esc(r.at)}</small></div><span class="flaps"></span><i>${L('分', 'min')}</i></div>`).join('') || `<p class="wl-n">${!S.here ? L('先喺首頁定位或者揀一個地方', 'Set a location on the home page first') : at ? L('附近暫時冇班次', 'No departures nearby') : L('攞緊班次…', 'Loading…')}</p>`; }
    [...$('wlB').querySelectorAll('.wl-r')].forEach((el, i) => { const e = list[i].etas[0]; setFlaps(el.querySelector('.flaps'), String(Math.min(99, mins(e.t))).padStart(2, '0')); el.classList.toggle('est', !!e.sched); });
    $('wlF').textContent = !navigator.onLine ? L('冇網絡，班次未必準', 'Offline. Times may be wrong') : at ? L(`${hhmm(at)} 更新 · 淺色係時間表估計`, `Updated ${hhmm(at)} · dimmed times are timetable estimates`) : '';
  };
  const load = async () => { if (busy || document.hidden || dead) return; busy = true; try { const r = await wallRows(x => { if (!dead && x.length) { rows = x; at = now(); paint(); } }); if (r) { rows = r; at = now(); } else if (!dead) setTimeout(load, 1500); } catch {} busy = false; if (!dead) paint(); };      // 邊個站返嚟先就先出；未定到位就好快再試
  const wake = async () => { try { if (!document.hidden && !dead) lock = await navigator.wakeLock?.request('screen'); } catch {} };
  const t1 = setInterval(() => { if (!document.hidden) paint(); }, 5000), t2 = setInterval(load, 30000), vis = () => { if (!document.hidden) { wake(); load(); } };
  document.addEventListener('visibilitychange', vis); window.addEventListener('resize', paint);
  const bar = document.querySelector('meta[name=theme-color]'), bar0 = bar?.content; bar?.setAttribute('content', '#0a0a0b'); document.documentElement.classList.add('walled');      // 狀態列跟住變黑
  p.addEventListener('close', () => { dead = true; if (bar) bar.content = bar0; document.documentElement.classList.remove('walled'); clearInterval(t1); clearInterval(t2); document.removeEventListener('visibilitychange', vis); window.removeEventListener('resize', paint); try { lock?.release(); } catch {} });
  paint(); wake(); load();
}
