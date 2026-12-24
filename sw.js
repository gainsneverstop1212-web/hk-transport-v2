// 港住走 service worker：快取 app 外殼（網絡優先），實時到站一律唔快取
const SHELL = 'hkgo-shell-v49';   // 同 js/core.js 嘅 APP_VER 一齊改
const FILES = ['./', './index.html', './css/app.css', './js/app.js', './js/core.js', './js/eta.js', './js/ui.js', './js/map.js',
  './js/home.js', './js/rain.js', './js/nearby.js', './js/route.js', './js/plan.js', './js/trip.js', './js/saved.js', './js/news.js', './js/fares.js', './js/wx.js', './js/habit.js', './js/alerts.js', './js/share.js', './js/report.js', './js/meet.js', './js/push.js', './js/push-config.js', './js/account.js', './js/account-config.js', './share.html',
  './manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon-32.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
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
  // Google 字體：快取優先（檔案唔會變），冇網都唔會變返預設字體
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); } return r; })));
    return;
  }
  if (u.origin !== location.origin && !leaflet) return;
  const req = e.request.mode === 'navigate' ? fetch(e.request.url, {cache: 'no-cache'}) : fetch(e.request, {cache: 'no-cache'});
  e.respondWith(req.then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then(r => r || (e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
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
