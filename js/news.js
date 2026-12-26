// 港住走 · 通告（運輸署特別交通消息）
import {S, $, esc, L, hhmm, lineName, icon} from './core.js';
import {on, goBack, favs} from './ui.js';

let items = null, at = 0, q = '';
const OVER = /現已(?:全線)?(?:解封|重開|重新開放|恢復|回復)|已(?:經)?(?:恢復正常|回復正常|重新開放)|\b(?:is|are|has|have)(?: now)?(?: been)? (?:re-?opened|resumed|back to normal|returned to normal)/i;
export function initNews(){
  try { q = sessionStorage.getItem('hkgo:newsQ') || ''; } catch {}
  $('v-news').innerHTML = `<div class="wrap"><button class="lk" type="button" id="newsBack">${icon.back}${L('返回', 'Back')}</button><h1 class="vh">${L('交通消息', 'Traffic news')}</h1>
    <div class="search">${'<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5" stroke="currentColor" stroke-width="2.4" fill="none"/><path d="m15 15 6 6" stroke="currentColor" stroke-width="2.4"/></svg>'}<input id="newsQ" type="search" placeholder="${L('篩選：路線號碼、地區、渡輪…', 'Filter: route, district, ferry…')}" aria-label="${L('篩選', 'Filter')}"></div>
    <div id="newsL"><p class="loading">${L('載入中…', 'Loading…')}</p></div>
    <p class="hint">${L('資料來源：運輸署特別交通消息。港鐵延誤會喺附近嘅港鐵站顯示。', 'Source: Transport Department special traffic news. MTR delays show on station rows.')}</p></div>`;
  $('newsBack').onclick = goBack;
  if (q) $('newsQ').value = q;
  $('newsQ').oninput = e => { q = e.target.value.trim().toLowerCase(); try { sessionStorage.setItem('hkgo:newsQ', q); } catch {} draw(); };
  on('tab', t => { if (t === 'news' && (!items || Date.now() - at > 120000)) load(); });
}
// 運輸署特別交通消息（路線出事通知都用呢個）
export async function fetchNews(){
  const x = await fetch(`https://resource.data.one.gov.hk/td/${S.set.lang === 'en' ? 'en' : 'tc'}/specialtrafficnews.xml`, {cache: 'no-store'}).then(r => r.text());
  const d = new DOMParser().parseFromString(x, 'text/xml');
  const g = (m, t) => m.getElementsByTagName(t)[0]?.textContent?.trim() || '';
  return [...d.getElementsByTagName('message')].map(m => ({id: g(m, 'msgID'), text: S.set.lang === 'en' ? g(m, 'EngText') : g(m, 'ChinText'), date: g(m, 'ReferenceDate')}))
    .filter(x => x.text);
}
async function load(){
  at = Date.now();
  try {
    items = await fetchNews();
  } catch { items = items || []; if (!items.length) $('newsL').innerHTML = `<p class="hint">${L('暫時載入唔到交通消息', 'Could not load traffic news')}</p><button class="btn-d sm" type="button" id="newsRetry">${L('再試', 'Retry')}</button>`; $('newsRetry')?.addEventListener('click', load); return; }
  draw();
}
// 你常用嘅路線（巴士號碼、港鐵綫名）：提到佢哋嘅消息排先
function mine(){
  const out = new Set();
  for (const [, d] of favs) {
    if (d.kind === 'bus') { const r = S.DB.routeList[d.key]; if (r) out.add(String(r.route).toUpperCase()); }
    else if (d.kind === 'mtr') { out.add(lineName(d.line)); }
  }
  return [...out];
}
// 巴士號碼要有上文下理先算（「第1A號線」、「1A、2及6號線」、「bus routes 1A, 2 and 6」），
// 免得日期、時間、「Route 3」幹線、「1 號碼頭」入面嘅數字當咗係巴士路線（以前英文版見到個 1 字就話 1 號巴士受影響）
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
export const hits = (text, keys) => keys.some(k => /^[0-9A-Z]+$/.test(k) ? hitsRoute(text, k) : text.includes(k));
function draw(){
  if (!items) return;
  const keys = mine();
  const list = items.filter(x => !q || x.text.toLowerCase().includes(q)).map(x => ({...x, mine: keys.length && hits(x.text, keys)}));
  // 已經解封、恢復嘅消息唔使再避開，排最後
  for (const x of list) x.over = OVER.test(x.text.split(/\n/)[0]);
  list.sort((a, b) => a.over - b.over || b.mine - a.mine);
  // 運輸署每則消息嘅「參考日期」都一樣，唔可以當每則消息嘅時間：改為一句資料更新時間
  const upd = `<p class="lbl pad">${L('最後檢查 ', 'Checked ')}${hhmm(at)}${keys.length ? ' · ' + L('同你常用路線有關嘅排先', 'news about your pinned routes first') : ''}</p>`;
  $('newsL').innerHTML = list.length ? upd + list.map((x, i) => {
    const lines = x.text.split(/\n+/).map(s => s.trim()).filter(Boolean);
    return `${x.over && !list[i - 1]?.over ? `<p class="lbl pad">${L('已經解決', 'Cleared')}</p>` : ''}<article class="news${x.mine ? ' mine' : ''}">${x.mine ? `<p class="news-d">${L('同你常用路線有關', 'About your pinned routes')}</p>` : ''}<h3>${esc(lines[0] || '')}</h3>${lines.length > 1 ? `<details><summary aria-label="${esc(L('詳情：', 'Details: ') + (lines[0] || '').slice(0, 40))}">${L('詳情', 'Details')}</summary>${lines.slice(1).map(s => `<p>${esc(s)}</p>`).join('')}</details>` : ''}</article>`;
  }).join('') : `<p class="hint">${q ? L('冇相關消息', 'No matching news') : L('暫時冇特別交通消息', 'No special traffic news right now')}</p>`;
}
