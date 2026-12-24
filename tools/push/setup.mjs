// 設定背景通知（只需要做一次）。先登入自己嘅免費 Cloudflare 帳戶：npx wrangler login
// 然後：node tools/push/setup.mjs
// 密鑰喺你部機產生，直接交俾 Cloudflare 保管，唔會寫入任何檔案，亦唔會顯示出嚟
import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url)), conf = fileURLToPath(new URL('../../js/push-config.js', import.meta.url)), toml = dir + 'wrangler.toml', NAME = 'rushing-push';
const wr = (args, input) => { const r = spawnSync('npx', ['wrangler', ...args], {cwd: dir, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe']}); if (r.status) { console.error(r.stdout + r.stderr); throw new Error('wrangler ' + args.slice(0, 2).join(' ') + ' 唔成功'); } return r.stdout; };
const old = readFileSync(conf, 'utf8'), had = /PUSH_KEY = '([^']+)'/.exec(old)?.[1];

const find = () => JSON.parse(wr(['d1', 'list', '--json'])).find(d => d.name === NAME)?.uuid;
let id = find(); if (!id) { wr(['d1', 'create', NAME]); id = find(); }
if (!id) throw new Error('搵唔到資料庫');
let pub = had, priv = null;
if (!had) { const k = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']); pub = Buffer.from(await crypto.subtle.exportKey('raw', k.publicKey)).toString('base64url'); priv = (await crypto.subtle.exportKey('jwk', k.privateKey)).d; }
writeFileSync(toml, `name = "${NAME}"
main = "worker.mjs"
compatibility_date = "2026-12-01"
[triggers]
crons = ["* * * * *"]
[[d1_databases]]
binding = "DB"
database_name = "${NAME}"
database_id = "${id}"
[vars]
SITE = "https://rushing-hk-82c6e.web.app"
ORIGINS = "^https://rushing-hk-82c6e(--[a-z0-9-]+)?\\\\.web\\\\.app$"
VAPID_PUBLIC = "${pub}"
`);
wr(['d1', 'execute', NAME, '--remote', '--yes', '--file', 'schema.sql']);
const url = /https:\/\/[^\s]+\.workers\.dev/.exec(wr(['deploy']))?.[0];
if (!url) throw new Error('部署咗，但搵唔到網址，請喺 Cloudflare 睇返');
if (priv) wr(['secret', 'put', 'VAPID_PRIVATE'], priv);
writeFileSync(conf, old.replace(/PUSH_URL = '[^']*'/, `PUSH_URL = '${url}'`).replace(/PUSH_KEY = '[^']*'/, `PUSH_KEY = '${pub}'`));
console.log(`✓ 完成：${url}\n已經填好 js/push-config.js，重新上線之後「我的」就會出現「背景通知」。`);
