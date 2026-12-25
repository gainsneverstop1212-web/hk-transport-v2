// 港住走 service worker：app 外殼用部機入面嗰份即刻開（成套一齊換版本），實時到站一律唔快取
const SHELL = 'hkgo-shell-v64';   // 同 js/core.js 嘅 APP_VER 一齊改
const FILES = ['./', './index.html', './css/app.css', './js/app.js', './js/core.js', './js/eta.js', './js/traffic.js', './js/morning.js', './js/hail.js', './js/wall.js', './js/lock.js', './js/ui.js', './js/map.js', './js/maplabel.js',
  './js/home.js', './js/rain.js', './js/nearby.js', './js/route.js', './js/plan.js', './js/trip.js', './js/saved.js', './js/news.js', './js/fares.js', './js/wx.js', './js/habit.js', './js/alerts.js', './js/share.js', './js/report.js', './js/meet.js', './js/lastcall.js', './js/exits.js', './js/ics.js', './data/exits.json', './data/tram.json', './js/push.js', './js/push-config.js', './js/account.js', './js/account-config.js', './share.html',
  './manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon-32.png'];
const LIB = 'hkgo-lib-v1';        // 字體同地圖程式：檔案唔會變，換版本都唔使再下載
// cache: 'reload'：一定要攞伺服器最新嗰份，唔可以將瀏覽器快取嘅舊檔案裝入新版本
// 字體：開過一次就成套存入部機，之後冇網都係同一個字款
const FONTS = ['https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&display=swap'];
async function warmFonts(){
  const c = await caches.open(LIB);
  for (const u of FONTS) {
    if (await c.match(u, {ignoreVary: true})) continue;
    const r = await fetch(u); if (!r.ok) continue;
    const css = await r.clone().text(), latin = css.split('/* latin */');
    const urls = [...(latin.length > 1 ? latin.slice(1).map(x => x.split('}')[0]).join('') : css).matchAll(/url\((https:[^)]+)\)/g)].map(m => m[1]);
    await Promise.all([...new Set(urls)].map(async x => { const f = await fetch(x); if (f.ok) await c.put(x, f); }));
    await c.put(u, r);
  }
}
self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('hkgo-shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // 絕對唔好攔截 Firebase Auth 嘅 /__/auth/* 路徑，否則會破壞 OAuth state 導致 missing initial state
  if (u.pathname.startsWith('/__/')) return;
  const leaflet = u.hostname === 'cdnjs.cloudflare.com' && u.pathname.includes('/leaflet/');
  // Google 字體、Leaflet、登入元件（網址有版本號）：快取優先（檔案唔會變），冇網都唔會變返預設字體，登入狀態亦即刻認得返
  const fbjs = u.hostname === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/');
  if (leaflet || fbjs || u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(e.request, {ignoreVary: true}).then(hit => hit || fetch(e.request).then(r => { if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(LIB).then(c => c.put(e.request, copy)); } return r; })));
    return;
  }
  if (u.origin !== location.origin) return;
  const nav = e.request.mode === 'navigate';
  if (u.search && !nav) return;                    // 檢查新版本、校時鐘：一定要問伺服器
  if (nav) e.waitUntil(warmFonts().catch(() => {}));
  // 外殼：部機有就即刻用，唔等網絡（𨋢入面、隧道「有格冇網」都開到）。新版本由 install 成套下載好先換，唔會新舊檔案撈亂
  e.respondWith(caches.open(SHELL).then(c => c.match(e.request, {ignoreSearch: nav})).then(hit => hit || fetch(e.request)
    .catch(() => nav ? caches.match('./index.html').then(r => r || Response.error()) : Response.error())));
});
// 背景通知：app 開住嗰陣本身已經會提，就唔好響兩次（iPhone 規定每次都要出通知，所以淨係轉做靜音）
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(self.clients.matchAll({type: 'window'}).then(cs => self.registration.showNotification(d.title || '港住走', {body: d.body || '', tag: d.tag || 'hkgo', icon: './icon-192.png', badge: './icon-192.png', silent: cs.some(c => c.visibilityState === 'visible')})));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type: 'window'}).then(cs => cs[0] ? cs[0].focus() : self.clients.openWindow('./')));
});
