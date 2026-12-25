// 港住走 · 鎖屏倒數：當自己播緊歌，令鎖咗機都見到幾時出門、幾時落車，計時亦唔會停
// 做法：循環播一段冇聲嘅音訊，再用 Media Session 將翻牌數字放上鎖屏播放器。要用家自己開，因為會停咗播緊嘅歌
import {S, store, L, sound, now} from './core.js';
import {on, emit} from './ui.js';

const RATE = 8000;
// 8-bit 單聲道 WAV；f(秒) 回傳 -1 至 1
function wav(sec, f){
  const n = Math.round(sec * RATE), b = new Uint8Array(44 + n), v = new DataView(b.buffer), s = (o, t) => [...t].forEach((c, i) => { b[o + i] = c.charCodeAt(0); });
  s(0, 'RIFF'); v.setUint32(4, 36 + n, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); s(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(f(i / RATE) * 127);
  return URL.createObjectURL(new Blob([b], {type: 'audio/wav'}));
}
const tone = t => { const k = Math.floor(t / .22), x = t - k * .22; return k > 2 ? 0 : Math.sin(2 * Math.PI * [880, 1175, 1568][k] * t) * Math.exp(-x * 9) * .8; };
let bed = null, ding = null, quiet = '', bell = '', live = false, last = '', span = null, card = null;
export const lockable = 'mediaSession' in navigator && 'MediaMetadata' in window;
export const locked = () => live;

const strip = s => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
// 鎖屏封面：翻牌
function art(big, small){
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d'), t = [...big].slice(0, 5), w = Math.min(190, 440 / t.length), h = Math.min(290, w * 1.6), x0 = 256 - w * t.length / 2, y0 = 190 - h / 2 + 20;
  x.fillStyle = '#0b0b0c'; x.fillRect(0, 0, 512, 512); x.textAlign = 'center'; x.textBaseline = 'middle';
  t.forEach((ch, i) => { const l = x0 + i * w + 6; const g = x.createLinearGradient(0, y0, 0, y0 + h); g.addColorStop(0, '#303034'); g.addColorStop(1, '#1a1a1c'); x.fillStyle = g; x.beginPath(); x.roundRect ? x.roundRect(l, y0, w - 12, h, 18) : x.rect(l, y0, w - 12, h); x.fill(); x.fillStyle = '#ffc91f'; x.font = `700 ${Math.round(h * .86)}px "Barlow Condensed", "Arial Narrow", sans-serif`; x.fillText(ch, l + w / 2 - 6, y0 + h / 2 + 6); x.fillStyle = '#0b0b0c'; x.fillRect(l, y0 + h / 2 - 2, w - 12, 4); });
  x.fillStyle = '#f4f4f2'; x.font = '600 52px -apple-system, "PingFang HK", "Noto Sans TC", sans-serif'; x.fillText(small, 256, 436, 470);
  return c.toDataURL('image/png');
}
function show(){
  if (!live || !card) return;
  const m = /^(?:(\d+):)?(\d+):(\d\d)$/.exec(card.big), sec = m ? (+(m[1] || 0) * 60 + +m[2]) * 60 + +m[3] : null, min = sec == null ? null : Math.ceil(sec / 60);
  const what = card.stage === 'prep' ? L('分鐘後出門', 'min to leave') : card.stage === 'go' ? L('分鐘後車到', 'min to arrival') : L('分鐘後落車', 'min to get off');
  const title = min == null ? strip(card.label) + (card.big && !/^\d/.test(card.big) ? ' ' + card.big : '') : min <= 0 ? strip(card.alert || card.label) : L(`${min} ${what}`, `${min} ${what}`);
  const sub = strip(card.lines?.[card.stage === 'prep' ? 1 : 0] || card.lines?.[0]), key = title + '|' + sub;
  if (key !== last) {
    last = key;
    try { navigator.mediaSession.metadata = new MediaMetadata({title, artist: sub, album: L('港住走', 'Rushing HK'), artwork: [{src: art(min == null ? '走' : String(min), min == null ? strip(card.label) : what), sizes: '512x512', type: 'image/png'}]}); } catch {}
  }
  // 進度條：鎖屏自己會逐秒行
  if (sec == null) return;
  const end = now() + sec * 1000;
  if (!span || span.stage !== card.stage || Math.abs(span.end - end) > 15000) { span = {stage: card.stage, end, dur: Math.max(60, sec)}; }
  try { navigator.mediaSession.setPositionState({duration: span.dur, position: Math.min(span.dur, Math.max(0, span.dur - sec)), playbackRate: 1}); } catch {}
}
// 一定要喺撳掣嗰下叫
export async function lockOn(){
  if (!lockable) return false;
  if (!bed) {
    quiet = wav(6, () => (Math.random() < .02 ? .008 : 0)); bell = wav(1.4, tone);
    bed = new Audio(quiet); bed.loop = true; bed.setAttribute('playsinline', ''); ding = new Audio(quiet); ding.setAttribute('playsinline', '');
    bed.addEventListener('pause', () => { if (live && !bed.ended) lockOff(); });           // 俾電話、其他 app 搶咗聲：即係冇再計緊，唔好扮開住
  }
  try { live = true; last = ''; span = null; ding.src = quiet; ding.play().catch(() => {}); await bed.play(); } catch { live = false; emit('lock'); return false; }
  for (const [a, f] of [['play', () => (live ? bed.play() : lockOn())], ['pause', lockOff], ['stop', lockOff]]) try { navigator.mediaSession.setActionHandler(a, f); } catch {}
  for (const a of ['seekbackward', 'seekforward', 'previoustrack', 'nexttrack']) try { navigator.mediaSession.setActionHandler(a, null); } catch {}
  try { navigator.mediaSession.playbackState = 'playing'; } catch {}
  sound.alt = () => { if (!live || !document.hidden) return false; ding.src = bell; ding.play().catch(() => {}); return true; };
  show(); emit('lock'); return true;
}
export function lockOff(){
  if (!live) return; live = false; sound.alt = null; span = null;
  bed.pause(); try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; } catch {}
  emit('lock');
}
on('triptick', c => { card = c; if (c.stage === 'done') setTimeout(lockOff, 2500); else show(); });          // 到咗：等埋提示聲先熄
on('tripend', () => { card = null; lockOff(); });
export const lockWanted = () => lockable && store.get('lockTrip', false);
export async function lockToggle(){ const v = !live; store.set('lockTrip', v); if (!v) { lockOff(); return false; } return lockOn(); }
