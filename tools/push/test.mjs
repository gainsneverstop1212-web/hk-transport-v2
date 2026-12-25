// 背景通知測試：唔使 Cloudflare、唔會上網。node tools/push/test.mjs
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import worker, {tick, hitsRoute, parseNews} from './worker.mjs';

const sq = new DatabaseSync(':memory:'); sq.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
const st = (q, a = []) => ({bind: (...b) => st(q, b), all: async () => ({results: sq.prepare(q).all(...a)}), first: async () => sq.prepare(q).get(...a) ?? null, run: () => sq.prepare(q).run(...a)});
const DB = {prepare: q => st(q), batch: async l => l.map(x => x.run())};
const u = b => Buffer.from(b).toString('base64url'), raw = async k => new Uint8Array(await crypto.subtle.exportKey('raw', k));
const vk = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
const env = {DB, SITE: 'https://example.test', ORIGINS: '^https://example\\.test$', VAPID_PUBLIC: u(await raw(vk.publicKey)), VAPID_PRIVATE: (await crypto.subtle.exportKey('jwk', vk.privateKey)).d};

// 扮收件手機：用自己條私鑰解返內容（對照 RFC 8291）
const phone = async n => { const kp = await crypto.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']), auth = crypto.getRandomValues(new Uint8Array(16)), pub = await raw(kp.publicKey);
  return {kp, auth, pub, sub: {endpoint: 'https://fcm.googleapis.com/fcm/send/' + n, keys: {p256dh: u(pub), auth: u(auth)}}}; };
const hk = async (salt, ikm, info, n) => Buffer.from(await crypto.subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt, info}, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
const open = async (p, b) => { b = Buffer.from(b); const salt = b.subarray(0, 16), as = b.subarray(21, 86);
  const s = Buffer.from(await crypto.subtle.deriveBits({name: 'ECDH', public: await crypto.subtle.importKey('raw', as, {name: 'ECDH', namedCurve: 'P-256'}, false, [])}, p.kp.privateKey, 256));
  const ikm = await hk(p.auth, s, Buffer.concat([Buffer.from('WebPush: info\0'), p.pub, as]), 32);
  const key = await crypto.subtle.importKey('raw', await hk(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const t = Buffer.from(await crypto.subtle.decrypt({name: 'AES-GCM', iv: await hk(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12)}, key, b.subarray(86)));
  assert.equal(t.at(-1), 2); return JSON.parse(t.subarray(0, -1)); };

let sent = [], status = 201, xml = '<body></body>', delay = 'N';
globalThis.fetch = async (url, o) => {
  if (url.includes('specialtrafficnews')) return new Response(xml);
  if (url.includes('getSchedule')) return Response.json({isdelay: delay});
  sent.push({url, ...o}); return new Response(null, {status});
};
const call = (path, body, origin = 'https://example.test') => worker.fetch(new Request('https://w.test' + path, {method: 'POST', headers: {Origin: origin}, body: JSON.stringify(body)}), env).then(r => r.status);
const A = await phone('a'), B = await phone('b'), M = 60000, T = Math.ceil(Date.now() / 300000) * 300000 + M;
const lines = [{k: '5C', n: '5C'}, {k: 'mtr:KTL', n: '觀塘綫', s: 'MOK'}];

assert.equal(await call('/v1/state', {sub: A.sub}, 'https://evil.test'), 403);
assert.equal(await call('/v1/state', {sub: {...A.sub, endpoint: 'https://evil.test/x'}}), 400);
assert.equal(await call('/v1/state', {sub: {...A.sub, endpoint: 'https://fcm.googleapis.com:8443/x'}}), 400);
assert.equal(await call('/v1/state', {sub: A.sub, lang: 'zh', lines, jobs: [{k: 'trip', at: T + 2 * M, title: '2 分鐘後出門', body: 'x'}]}), 204);
assert.equal(await call('/v1/state', {sub: B.sub, lang: 'en', lines: [{k: '1A', n: '1A'}], jobs: []}), 204);

await tick(env, T); assert.equal(sent.length, 0, '未夠鐘唔可以發');
await tick(env, T + 2 * M); assert.equal(sent.length, 1);
assert.deepEqual(await open(A, sent[0].body), {title: '2 分鐘後出門', body: 'x', tag: 'hkgo-u:trip'});
const [, jwt] = /^vapid t=([^,]+), k=/.exec(sent[0].headers.Authorization), [h, p, s] = jwt.split('.');
assert.ok(await crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, vk.publicKey, Buffer.from(s, 'base64url'), Buffer.from(h + '.' + p)));
assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://fcm.googleapis.com');
await tick(env, T + 3 * M); assert.equal(sent.length, 1, '同一個提示唔可以響兩次');

// 改咗出門時間：舊提示要換走；遲咗太耐唔再發
await call('/v1/state', {sub: A.sub, lines, jobs: [{k: 'trip', at: T + 6 * M, title: '舊', body: ''}]});
await call('/v1/state', {sub: A.sub, lines, jobs: [{k: 'trip', at: T + 8 * M, title: '新', body: ''}]});
sent = []; await tick(env, T + 6 * M); assert.equal(sent.length, 0);
await tick(env, T + 30 * M); assert.equal(sent.length, 0, '過咗 10 分鐘嘅出門提示冇用');

// 交通消息：開機時已有嘅唔通知，新嘅只通知有關嘅人，同一則只一次
const msg = (id, zh, en) => `<message><msgID>${id}</msgID><ChinText>${zh}</ChinText><EngText>${en}</EngText></message>`;
xml = msg(1, '舊消息 5C號線', 'old'); sent = []; sq.exec('DELETE FROM seen');
await tick(env, T + 34 * M); assert.equal(sent.length, 0);
xml += msg(2, '因交通意外，第5C號線改道 &amp; 延誤', 'Route 5C diverted'); await tick(env, T + 39 * M); await tick(env, T + 40 * M);
assert.equal(sent.length, 1); assert.deepEqual(await open(A, sent[0].body), {title: '你常用嘅 5C 受影響', body: '因交通意外，第5C號線改道 & 延誤', tag: 'hkgo-n:td:2'});
await tick(env, T + 44 * M); await tick(env, T + 45 * M); assert.equal(sent.length, 1);
delay = 'Y'; sent = []; await tick(env, T + 49 * M); await tick(env, T + 50 * M); await tick(env, T + 54 * M); await tick(env, T + 55 * M);
assert.equal(sent.length, 1); assert.match((await open(A, sent[0].body)).title, /觀塘綫/);

// 對方忙：留返下次；用家已經取消：刪走
delay = 'N'; await call('/v1/state', {sub: B.sub, lines: [], jobs: [{k: 'meet', at: Date.now() + M, title: 'm', body: ''}]});
status = 503; sent = []; const N = Date.now() + 2 * M; await tick(env, N); status = 201; await tick(env, N + M); assert.equal(sent.length, 2);
await call('/v1/state', {sub: B.sub, lines: [], jobs: [{k: 'meet', at: Date.now() + M, title: 'm', body: ''}]});
status = 410; await tick(env, N); assert.equal(sq.prepare('SELECT COUNT(*) n FROM subs').get().n, 1);
assert.equal(await call('/v1/off', {endpoint: A.sub.endpoint}), 204); assert.equal(sq.prepare('SELECT COUNT(*) n FROM subs').get().n + sq.prepare('SELECT COUNT(*) n FROM jobs').get().n, 0);

// 判斷方法要同 app 一樣
const app = readFileSync(new URL('../../js/news.js', import.meta.url), 'utf8'), mine = readFileSync(new URL('./worker.mjs', import.meta.url), 'utf8'), g = s => /const RT = [^]*?export const hitsRoute = .*/.exec(s)[0];
assert.equal(g(app), g(mine)); assert.ok(!hitsRoute('12月5日 10時', '5')); assert.ok(hitsRoute('九巴第1A、2及6號線改道', '2')); assert.ok(!hitsRoute('Route 3 closed, buses delayed', '1')); assert.equal(parseNews(xml).length, 2);
console.log('✓ 背景通知測試合格');
