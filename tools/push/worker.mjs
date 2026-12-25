// 港住走 · 背景通知伺服器（Cloudflare Workers + D1，免費版夠用）
// 每分鐘：發送夠鐘嘅提示；每 5 分鐘：睇運輸署消息同港鐵延誤，有關嘅先通知
// 只會儲：通知地址、語言、路線名、提示時間同文字。冇位置、冇帳戶
const enc = new TextEncoder();
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
// 只准發去瀏覽器公司嘅通知伺服器，唔可以借呢度去打其他網址
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
const PER_TICK = 25, MAX_JOBS = 6, MAX_LINES = 12, MAX_SUBS = 2000;

const hkdf = async (salt, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt, info}, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
// RFC 8291：內容用收件手機嘅公鑰加密，中間嘅通知伺服器睇唔到
export async function encrypt(sub, text){
  const ua = unb(sub.keys.p256dh), auth = unb(sub.keys.auth), salt = crypto.getRandomValues(new Uint8Array(16));
  const kp = await crypto.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const peer = await crypto.subtle.importKey('raw', ua, {name: 'ECDH', namedCurve: 'P-256'}, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({name: 'ECDH', public: peer}, kp.privateKey, 256));
  const ikm = await hkdf(auth, secret, cat(enc.encode('WebPush: info\0'), ua, as), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, 65]), as, ct);
}
// RFC 8292：證明係我哋發出（每個通知伺服器一張證，同一轉重用）
async function vapid(env, aud, memo){
  if (memo.has(aud)) return memo.get(aud);
  const pub = unb(env.VAPID_PUBLIC);
  const key = await crypto.subtle.importKey('jwk', {kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: env.VAPID_PRIVATE}, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['sign']);
  const body = b64u(enc.encode(JSON.stringify({typ: 'JWT', alg: 'ES256'}))) + '.' + b64u(enc.encode(JSON.stringify({aud, exp: Math.floor(Date.now() / 1000) + 43200, sub: env.SITE})));
  const h = `vapid t=${body}.${b64u(await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, key, enc.encode(body)))}, k=${env.VAPID_PUBLIC}`;
  memo.set(aud, h); return h;
}
async function send(env, sub, msg, memo){
  const r = await fetch(sub.endpoint, {method: 'POST', headers: {TTL: '600', Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: await vapid(env, new URL(sub.endpoint).origin, memo)}, body: await encrypt(sub, JSON.stringify(msg))});
  return r.status;
}

const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
const okSub = s => { try { const u = new URL(s.endpoint); return u.protocol === 'https:' && !u.port && HOSTS.test(u.hostname) && s.endpoint.length < 1000 && unb(s.keys.p256dh).length === 65 && unb(s.keys.auth).length === 16; } catch { return false; } };
const idOf = async ep => b64u(await crypto.subtle.digest('SHA-256', enc.encode(ep)));

async function state(env, b){
  if (!okSub(b?.sub)) return 400;
  const id = await idOf(b.sub.endpoint), t = Date.now(), db = env.DB;
  const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, MAX_LINES).map(l => ({k: str(l?.k, 12), n: str(l?.n, 24), s: str(l?.s, 6)})).filter(l => /^(mtr:[A-Z]{2,4}|[0-9A-Z]{1,6})$/.test(l.k) && l.n);
  const jobs = (Array.isArray(b.jobs) ? b.jobs : []).slice(0, MAX_JOBS).map(j => ({k: 'u:' + str(j?.k, 12), at: Math.round(+j?.at), title: str(j?.title, 80), body: str(j?.body, 160)})).filter(j => j.title && j.at > t - 60000 && j.at < t + 8 * 864e5);
  const known = await db.prepare('SELECT 1 FROM subs WHERE id=?').bind(id).first();
  if (!known && (await db.prepare('SELECT COUNT(*) n FROM subs').first()).n >= MAX_SUBS) return 503;
  await db.batch([
    db.prepare('INSERT INTO subs(id,sub,lang,lines,updated) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET sub=excluded.sub,lang=excluded.lang,lines=excluded.lines,updated=excluded.updated')
      .bind(id, JSON.stringify({endpoint: b.sub.endpoint, keys: {p256dh: b.sub.keys.p256dh, auth: b.sub.keys.auth}}), b.lang === 'en' ? 'en' : 'zh', JSON.stringify(lines), t),
    db.prepare("DELETE FROM jobs WHERE sid=? AND k LIKE 'u:%'").bind(id),
    ...jobs.map(j => db.prepare('INSERT OR REPLACE INTO jobs(sid,k,at,title,body) VALUES(?,?,?,?,?)').bind(id, j.k, j.at, j.title, j.body))
  ]);
  return 200;
}
const drop = (env, id) => env.DB.batch([env.DB.prepare('DELETE FROM jobs WHERE sid=?').bind(id), env.DB.prepare('DELETE FROM subs WHERE id=?').bind(id)]);

// 由 const RT 到 hitsRoute 同 js/news.js 一字不差（test.mjs 會比對）：巴士號碼要有上文下理先算
const RT = '[A-Z]{0,2}\\d{1,3}[A-Z]{0,2}', LIST = `${RT}(?:號?(?:線)?\\s*(?:、|，|,|及|和|與|或|&|\\band\\b|\\s)+\\s*(?:第)?${RT})*`;
const RX = [`(?:第|路線)\\s*(${LIST})(?![A-Z\\d]|\\s*號?\\s*(?:幹線|閘|碼頭|風球|出口|月台|泊位))`, `(${LIST})\\s*號(?:巴士|小巴|專線小巴)?(?:路線|線)`, `\\b(?:routes?|service)\\s*(?:nos?\\.?)?\\s*(${LIST})\\b`].map(x => new RegExp(x, 'gi'));
const rtCache = new Map();
export function newsRoutes(text){
  if (rtCache.has(text)) return rtCache.get(text);
  const out = new Set();
  for (const p of text.split(/[\n。；]+|\.\s(?=[A-Z][a-z])/)) {
    if (!/巴士|小巴|路線|號線|九巴|城巴|嶼巴|\bbus|minibus|KMB|Citybus|NLB|GMB|Long Win/i.test(p)) continue;
    for (const rx of RX) for (const m of p.matchAll(rx)) for (const t of m[1].match(new RegExp(RT, 'gi')) || []) out.add(t.toUpperCase());
  }
  if (rtCache.size > 200) rtCache.clear();
  rtCache.set(text, out); return out;
}
export const hitsRoute = (text, k) => newsRoutes(text).has(k);
const unx = s => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim();
export const parseNews = x => [...x.matchAll(/<message>([\s\S]*?)<\/message>/g)].map(m => { const g = t => unx((new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(m[1]) || [])[1] || ''); return {id: g('msgID'), zh: g('ChinText'), en: g('EngText')}; }).filter(m => m.id && (m.zh || m.en));

async function watch(env, t){
  const db = env.DB, subs = (await db.prepare("SELECT id,lang,lines FROM subs WHERE lines<>'[]'").all()).results.map(s => ({...s, lines: JSON.parse(s.lines)}));
  if (!subs.length) return;
  const seen = new Set((await db.prepare('SELECT id FROM seen').all()).results.map(r => r.id)), ev = [];
  const news = await fetch('https://resource.data.one.gov.hk/td/tc/specialtrafficnews.xml').then(r => r.ok ? r.text() : '').then(parseNews).catch(() => null);
  // 第一次開機：現有消息只記低，唔會一次過通知晒
  const first = !seen.has('init'), mark = first ? ['init'] : [];
  for (const m of news || []) if (!seen.has('td:' + m.id)) { mark.push('td:' + m.id); if (!first) ev.push({id: 'td:' + m.id, hit: l => l.k.startsWith('mtr:') ? m.zh.includes(l.n) || m.en.includes(l.n) : hitsRoute(m.zh, l.k), text: s => (s.lang === 'en' && m.en || m.zh).split(/\n/)[0].slice(0, 160)}); }
  const rail = new Map(); for (const s of subs) for (const l of s.lines) if (l.k.startsWith('mtr:') && /^[A-Z]{3}$/.test(l.s)) rail.set(l.k, l);
  const day = new Date(t + 288e5).toISOString().slice(0, 10);
  await Promise.all([...rail.values()].slice(0, 10).map(async l => {
    const id = `${l.k}:${day}`; if (seen.has(id)) return;
    const d = await fetch(`https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=${l.k.slice(4)}&sta=${l.s}`).then(r => r.json()).catch(() => null);
    if (d?.isdelay === 'Y') { mark.push(id); ev.push({id, hit: x => x.k === l.k, text: s => s.lang === 'en' ? 'Train service delayed' : '列車服務延誤'}); }
  }));
  const q = [];
  for (const e of ev) for (const s of subs) {
    const h = s.lines.filter(e.hit); if (!h.length) continue;
    const n = h.map(l => l.n).slice(0, 3);
    q.push(db.prepare('INSERT OR IGNORE INTO jobs(sid,k,at,title,body) VALUES(?,?,?,?,?)').bind(s.id, 'n:' + e.id, t, s.lang === 'en' ? `${n.join(', ')} affected` : `你常用嘅 ${n.join('、')} 受影響`, e.text(s)));
  }
  for (const id of mark) q.push(db.prepare('INSERT OR IGNORE INTO seen(id,at) VALUES(?,?)').bind(id, t));
  for (let i = 0; i < q.length; i += 90) await db.batch(q.slice(i, i + 90));
}
export async function tick(env, t = Date.now()){
  const db = env.DB, min = Math.floor(t / 60000);
  // 遲咗 10 分鐘以上嘅出門提示已經冇用；消息可以遲到 1 小時
  const late = (await db.prepare("DELETE FROM jobs WHERE at < CASE WHEN k LIKE 'u:%' THEN ? ELSE ? END RETURNING k").bind(t - 600000, t - 3600000).all()).results.length;
  const due = (await db.prepare('SELECT j.sid,j.k,j.title,j.body,s.sub FROM jobs j JOIN subs s ON s.id=j.sid WHERE j.at<=? ORDER BY j.k DESC, j.at LIMIT ?').bind(t, PER_TICK).all()).results;
  const memo = new Map(), done = [], gone = new Set();
  await Promise.all([...new Set(due.map(j => new URL(JSON.parse(j.sub).endpoint).origin))].map(a => vapid(env, a, memo)));
  await Promise.all(due.map(async j => {
    const st = await send(env, JSON.parse(j.sub), {title: j.title, body: j.body, tag: 'hkgo-' + j.k}, memo).catch(() => 0);
    if (st === 404 || st === 410) gone.add(j.sid);
    else if (st && st !== 429 && st < 500) done.push(j);            // 對方伺服器忙：留返下一分鐘再試
  }));
  if (done.length) await db.batch(done.map(j => db.prepare('DELETE FROM jobs WHERE sid=? AND k=?').bind(j.sid, j.k)));
  for (const id of gone) await drop(env, id);
  if (min % 5 === 0) await watch(env, t);
  if (min % 1440 === 0) await db.batch([db.prepare("DELETE FROM seen WHERE id<>'init' AND at<?").bind(t - 7 * 864e5), db.prepare('DELETE FROM jobs WHERE sid IN (SELECT id FROM subs WHERE updated<?)').bind(t - 60 * 864e5), db.prepare('DELETE FROM subs WHERE updated<?').bind(t - 60 * 864e5)]);
  return {sent: done.length, gone: gone.size, late};
}
export default {
  async fetch(req, env){
    const o = req.headers.get('Origin') || '', ok = new RegExp(env.ORIGINS).test(o);
    const h = {'Access-Control-Allow-Origin': ok ? o : 'null', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Max-Age': '86400', Vary: 'Origin'};
    const out = st => new Response(null, {status: st === 200 ? 204 : st, headers: h});
    if (!ok) return out(403);
    if (req.method === 'OPTIONS') return out(200);
    if (req.method !== 'POST') return out(405);
    const txt = await req.text(); if (txt.length > 8000) return out(413);
    let b; try { b = JSON.parse(txt); } catch { return out(400); }
    const p = new URL(req.url).pathname;
    if (p === '/v1/state') return out(await state(env, b));
    if (p === '/v1/off' && typeof b?.endpoint === 'string') { await drop(env, await idOf(b.endpoint)); return out(200); }
    return out(404);
  },
  async scheduled(ev, env, ctx){ ctx.waitUntil(tick(env, ev.scheduledTime)); }
};
