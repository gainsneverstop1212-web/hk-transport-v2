// 港住走 · 帳戶：Apple／Google 登入，將設定、常用地點、常用路線、通勤紀錄同步到雲端（Firebase）
// · 唔登入照用得：所有資料照舊存喺部機
// · 登入之後：每次改設定、加常用地點都會自動上傳；喺另一部手機登入就會攞返晒
// · 衝突：每樣資料記住最後修改時間，新嘅蓋舊嘅
// · 隨時可以登出（部機資料保留）或者刪除帳戶（雲端資料即刻刪除）
import {S, $, esc, store, L, toast, hhmm, applyTextSize} from './core.js';
import {emit, on, reloadSyncedUI} from './ui.js';
import {FIREBASE_CONFIG, PROVIDERS, GOOGLE_CLIENT_ID} from './account-config.js';

// 會同步嘅資料（唔包括你最後所在位置、進行中嘅行程、快取）
export const SYNC_KEYS = ['settings', 'places', 'favs2', 'habitLog', 'tripLog', 'tripBuf', 'recentRoutes', 'planRecent', 'destCount', 'destNo', 'nearMode', 'planSort', 'planNoAir', 'carSpots', 'morning'];
const ARR_KEYS = new Set(['favs2', 'habitLog', 'tripLog', 'recentRoutes', 'planRecent', 'destNo']);
const OBJ_KEYS = new Set(['settings', 'places', 'destCount', 'carSpots', 'morning']);
const META = 'syncMeta';
const FB = 'https://www.gstatic.com/firebasejs/10.14.1/';
let be = null, loading = null, user = null, lastSync = store.get('syncAt', 0), upT = null, busy = false, signingIn = false, gsiLoading = null, gsiReady = false;
export const enabled = () => !!FIREBASE_CONFIG || !!be?.fake;
export const currentUser = () => user;
// 登入元件要幾秒先載入好（更新完、慢網會更耐）。上次登入咗就先記住係邊個，唔好即刻顯示「登入帳戶」，等人以為登入冇咗
let settled = false, failed = false, expired = false, tryT = null, tries = 0;
const WHO = 'acctUser';
const pending = () => !user && !settled && !be?.fake && store.get('acctSeen', false) && !(failed && !store.get(WHO, null));
function setUser(u){
  user = u || null; settled = true; failed = false;
  if (user) { expired = false; store.set(WHO, {n: (user.displayName || '').trim(), e: (user.email || '').trim()}, true); store.set('acctSeen', true, true); }
  emit('account');
}
const isSameAuthOrigin = () => location.hostname === FIREBASE_CONFIG?.authDomain;
const useGis = () => !!GOOGLE_CLIENT_ID && isSameAuthOrigin() && !be?.fake;

function loadGsi(){
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  return gsiLoading || (gsiLoading = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => res(window.google?.accounts?.id);
    s.onerror = rej;
    document.head.appendChild(s);
  }).catch(e => { gsiLoading = null; throw e; }));
}

function validSyncValue(k, raw){
  if (typeof raw !== 'string') return false;
  try {
    const v = JSON.parse(raw);
    if (ARR_KEYS.has(k)) return Array.isArray(v);
    if (OBJ_KEYS.has(k)) return !!v && typeof v === 'object' && !Array.isArray(v);
    return true;
  } catch { return false; }
}

/* ---------- 後端（Firebase，用到先載入，唔登入就唔會下載） ---------- */
async function backend(){
  if (be) return be;
  if (!FIREBASE_CONFIG) throw new Error('not configured');
  return loading || (loading = (async () => {
    const [{initializeApp}, A, F] = await Promise.all([import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js')]);
    // 如果擺喺 Firebase Hosting（rushing-hk-82c6e.web.app），authDomain 直接用同網域，徹底消除 Safari/Chrome 第三方儲存隔離
    const cfg = isSameAuthOrigin() ? {...FIREBASE_CONFIG, authDomain: location.hostname} : FIREBASE_CONFIG;
    const app = initializeApp(cfg), auth = A.getAuth(app), db = F.getFirestore(app);
    auth.languageCode = S.set.lang === 'en' ? 'en' : 'zh-TW';
    const ref = uid => F.doc(db, 'users', uid);
    const makeProvider = kind => {
      const p = kind === 'apple' ? new A.OAuthProvider('apple.com') : new A.GoogleAuthProvider();
      if (kind === 'apple') { p.addScope('email'); p.addScope('name'); p.setCustomParameters({locale: S.set.lang === 'en' ? 'en_US' : 'zh_HK'}); }
      else p.setCustomParameters({prompt: 'select_account'});
      return p;
    };
    be = {
      onUser: cb => A.onAuthStateChanged(auth, cb),
      checkRedirect: () => A.getRedirectResult(auth).catch(() => null),
      signIn: kind => {
        const p = makeProvider(kind);
        // 一律優先用同源同步 signInWithPopup（避免 iOS Safari 喺跳轉返嚟時清空 sessionStorage 導致 missing initial state）；
        // 只有同源環境下真係被 popup-blocked 先用 redirect 後備。
        return A.signInWithPopup(auth, p).then(r => r.user, err => {
          const c = err?.code || '';
          if (isSameAuthOrigin() && /popup-blocked|operation-not-supported/.test(c)) {
            store.set('acctSeen', true, true);
            return A.signInWithRedirect(auth, p).then(() => null);
          }
          throw err;
        });
      },
      signInWithIdToken: idToken => A.signInWithCredential(auth, A.GoogleAuthProvider.credential(idToken)).then(r => r.user),
      signOut: () => A.signOut(auth),
      read: async uid => { const d = await F.getDoc(ref(uid)); return d.exists() ? d.data() : null; },
      write: (uid, data) => F.setDoc(ref(uid), {...data, updatedAt: F.serverTimestamp()}, {merge: true}),
      remove: async u => {
        await F.deleteDoc(ref(u.uid));
        try { await A.deleteUser(u); }
        catch (e) {
          // 太耐冇登入：Firebase 要求再登入一次先可以刪除帳戶
          if (e?.code !== 'auth/requires-recent-login') throw e;
          const kind = (u.providerData[0]?.providerId || '').includes('apple') ? new A.OAuthProvider('apple.com') : new A.GoogleAuthProvider();
          await A.reauthenticateWithPopup(u, kind); await A.deleteUser(u);
        }
      }
    };
    return be;
  })().catch(e => { loading = null; throw e; }));
}
// 測試用：換一個假後端
export function _useBackend(fake){ be = fake; }

/* ---------- 同步 ---------- */
const meta = () => { const m = store.get(META, {}); return m && typeof m === 'object' ? m : {}; };
const snapshot = () => { const data = {}, m = meta(); for (const k of SYNC_KEYS) { const v = localStorage.getItem('hkgo:' + k); if (v != null) data[k] = v; } return {data, meta: m}; };
// 部機改咗資料：記低時間，有登入就（1.5 秒後）上傳
store.onChange = k => {
  if (!SYNC_KEYS.includes(k)) return;
  const m = meta(); m[k] = Date.now(); store.set(META, m, true);
  if (user) { clearTimeout(upT); upT = setTimeout(upload, 1500); }
};
async function upload(){
  if (!user || !be) return;
  try { await be.write(user.uid, snapshot()); lastSync = Date.now(); store.set('syncAt', lastSync, true); emit('account'); }
  catch { clearTimeout(upT); upT = setTimeout(upload, 30000); }   // 冇網：30 秒後再試
}
// 即時將雲端還原嘅資料套用到而家個畫面（唔使粗暴 reload，只有語言變咗先重載一次）
function applyRestored(prevLang){
  const nextSet = store.get('settings', null);
  if (nextSet && typeof nextSet === 'object') Object.assign(S.set, nextSet);
  applyTextSize();
  reloadSyncedUI();
  emit('account');
  if (S.set.lang !== prevLang && !sessionStorage.getItem('hkgo:langSynced')) {
    try { sessionStorage.setItem('hkgo:langSynced', '1'); } catch {}
    setTimeout(() => location.reload(), 600);
  }
}
// 首次登入多裝置合併：保留兩邊各自收藏嘅路線同自訂地點，唔會直接蓋走另一部機嘅收藏
function mergeFavsJson(localRaw, remoteRaw){
  try {
    const loc = JSON.parse(localRaw), rem = JSON.parse(remoteRaw);
    if (!Array.isArray(loc) || !Array.isArray(rem)) return remoteRaw;
    const m = new Map();
    for (const e of rem) if (Array.isArray(e) && e.length === 2) m.set(e[0], e[1]);
    for (const e of loc) if (Array.isArray(e) && e.length === 2) {
      const prev = m.get(e[0]);
      if (!prev || (e[1]?.at || 0) > (prev?.at || 0)) m.set(e[0], e[1]);
    }
    return JSON.stringify([...m.entries()]);
  } catch { return remoteRaw; }
}
function mergePlacesJson(localRaw, remoteRaw){
  try {
    const loc = JSON.parse(localRaw), rem = JSON.parse(remoteRaw);
    if (!loc || !rem || typeof loc !== 'object' || typeof rem !== 'object') return remoteRaw;
    const custom = Array.isArray(rem.custom) ? [...rem.custom] : [];
    for (const c of (Array.isArray(loc.custom) ? loc.custom : [])) {
      if (!c || !isFinite(+c.lat) || !isFinite(+c.lng)) continue;
      if (!custom.some(x => x && Math.abs(+x.lat - +c.lat) < 0.001 && Math.abs(+x.lng - +c.lng) < 0.001)) custom.push(c);
    }
    return JSON.stringify({home: rem.home || loc.home || null, work: rem.work || loc.work || null, custom});
  } catch { return remoteRaw; }
}
// 登入／開 app：雲端同部機逐樣比較，新嘅蓋舊嘅；首次登入自動合併兩邊收藏；驗證格式正常先寫入
export async function pullAndMerge(firstSignIn = false){
  if (!user || !be || busy) return false;
  busy = true;
  const prevLang = S.set.lang;
  try {
    const remote = await be.read(user.uid), rm = remote?.meta || {}, rd = remote?.data || {}, lm = meta();
    let changed = false, needUp = !remote;
    for (const k of SYNC_KEYS) {
      const lt = lm[k] || 0, rt = rm[k] || 0, local = localStorage.getItem('hkgo:' + k);
      if (firstSignIn && local != null && rd[k] != null && validSyncValue(k, rd[k]) && (k === 'favs2' || k === 'places')) {
        const merged = k === 'favs2' ? mergeFavsJson(local, rd[k]) : mergePlacesJson(local, rd[k]);
        if (merged !== local) { try { localStorage.setItem('hkgo:' + k, merged); changed = true; } catch {} }
        if (merged !== rd[k]) { lm[k] = Math.max(lt, rt, Date.now()); needUp = true; }
        else lm[k] = Math.max(lt, rt);
        continue;
      }
      if (rd[k] != null && rt > lt && validSyncValue(k, rd[k])) {
        if (rd[k] !== local) { try { localStorage.setItem('hkgo:' + k, rd[k]); changed = true; } catch {} }
        lm[k] = rt;
      } else if (local != null && (lt > rt || rd[k] == null)) { needUp = true; if (!lm[k]) lm[k] = 1; }
    }
    store.set(META, lm, true);
    if (needUp) await be.write(user.uid, snapshot());
    lastSync = Date.now(); store.set('syncAt', lastSync, true);
    if (changed) applyRestored(prevLang);
    else emit('account');
    return changed;
  } catch (e) { console.warn('pullAndMerge', e); return false; }
  finally { busy = false; }
}

/* ---------- 開 app ---------- */
export function initAccount(){
  if (!enabled()) return;
  // 一開「常用」頁就預載 Firebase 登入元件，確保撳「用 Google 登入」嗰刻係 100% 同步開窗（解決手機 Safari 揀完帳戶卡死）
  on('tab', t => { if (t === 'saved' && !be && !loading) backend().then(watch).catch(() => {}); });
  // 之前登入過就喺開機時即刻載入並檢查跳轉登入結果
  if (!store.get('acctSeen', false) && !be?.fake) return;
  setTimeout(connect, 400);
  const again = () => { if (failed && !document.hidden) { tries = 0; connect(); } };
  window.addEventListener('online', again); document.addEventListener('visibilitychange', again);
}
// 載入唔到登入元件：隔一陣自動再試，唔使用家重新登入
function connect(){
  clearTimeout(tryT);
  if (watching) return;
  backend().then(async b => { await b.checkRedirect?.(); watch(b); }).catch(() => {
    failed = true; emit('account');
    if (tries < 6) tryT = setTimeout(connect, Math.min(60000, 3000 * 2 ** tries++));
  });
}
let watching = false;
function watch(b){
  if (watching) return; watching = true;
  b.onUser(async u => {
    if (!u && store.get(WHO, null)) { expired = true; store.del(WHO, true); }      // 本身登入咗，但 Google／Firebase 話已經失效
    setUser(u);
    if (user && !signingIn && await pullAndMerge()) {
      toast(L('已攞返你帳戶嘅設定同常用地點', 'Restored your settings and places'), 2500);
    }
  });
}
export function signIn(kind){
  if (!be) {
    // 元件未預載完：先背景載入，叫用家再撳一次（唔可以 await 完先開彈窗，手機 Safari 會卡死）
    toast(L('準備緊登入元件，請稍候再撳一次…', 'Preparing sign-in. Tap again in a second…'), 2500);
    return backend().then(b => { watch(b); toast(L('準備好，請再撳一次登入', 'Ready. Tap Sign in again'), 2500); }).catch(() => {
      toast(L('載入唔到登入服務，請檢查網絡', 'Could not load sign-in. Check connection'), 3500);
    });
  }
  signingIn = true;
  watch(be);
  // 同步呼叫 be.signIn(kind)，唔經任何 await！
  const p = be.signIn(kind);
  return Promise.resolve(p).then(async u => {
    if (!u) return;                                   // 跳轉登入中
    setUser(u);
    const changed = await pullAndMerge(true);
    toast(changed ? L('登入咗，已攞返你之前嘅設定', 'Signed in. Settings restored') : L('登入咗，你嘅設定會自動同步', 'Signed in. Your settings will sync'), 3000);
  }).catch(e => {
    const c = e?.code || '';
    if (/popup-closed|cancelled-popup/.test(c)) return;
    toast(/popup-blocked/.test(c) ? L('瀏覽器擋咗登入視窗，請容許彈出視窗再試', 'Pop-up blocked. Allow pop-ups and try again')
      : /network/.test(c) ? L('網絡問題，登入唔到', 'Network problem. Could not sign in')
      : /unauthorized-domain/.test(c) ? L('呢條試用網址未開通 Google 登入，其他功能照用得', 'Sign-in isn’t enabled on this preview address. Everything else works')
      : /not configured/.test(e?.message || '') ? L('帳戶功能未開通', 'Accounts are not set up yet')
      : L('登入唔到，請再試', 'Could not sign in. Please try again'), 4000);
  }).finally(() => {
    signingIn = false;
  });
}
export async function signInWithGoogleToken(idToken){
  if (!idToken) return;
  signingIn = true;
  try {
    const b = await backend(); watch(b);
    const u = await b.signInWithIdToken(idToken);
    if (!u) return;
    setUser(u);
    const changed = await pullAndMerge(true);
    toast(changed ? L('登入咗，已攞返你之前嘅設定', 'Signed in. Settings restored') : L('登入咗，你嘅設定會自動同步', 'Signed in. Your settings will sync'), 3000);
  } catch (e) {
    console.error('GIS signIn', e);
    toast(L('登入唔到，請再試', 'Could not sign in. Please try again'), 4000);
  } finally {
    signingIn = false;
  }
}
// 喺 Firebase Hosting 同源環境掛載 Google 官方 GIS 登入掣（完全唔經 /__/auth/handler，零 missing initial state）
export function mountGoogleBtn(){
  const host = $('gsiBtn');
  if (!host || user || !useGis()) return;
  loadGsi().then(gid => {
    if (!gid || !$('gsiBtn') || user) return;
    if (!gsiReady) {
      gid.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: res => { if (res?.credential) signInWithGoogleToken(res.credential); },
        ux_mode: 'popup',
        use_fedcm_for_prompt: true
      });
      gsiReady = true;
    }
    const box = $('gsiBtn');
    box.innerHTML = '';
    const w = Math.min(360, Math.max(240, Math.round(box.clientWidth || 300)));
    gid.renderButton(box, {
      type: 'standard',
      theme: 'filled_black',
      size: 'large',
      shape: 'rectangular',
      text: 'signin_with',
      locale: S.set.lang === 'en' ? 'en' : 'zh_HK',
      width: w
    });
  }).catch(() => {
    // 如果 GIS 載入唔到，顯示返後備登入掣
    const fb = $('gsiFallback'); if (fb) fb.hidden = false;
  });
}
export async function signOut(){
  store.del(WHO, true);
  // 最多等 2.5 秒上傳：冇網嗰陣 Firebase 會一直等，之前撳咗登出會冇反應
  try { await Promise.race([upload(), new Promise(r => setTimeout(r, 2500))]); clearTimeout(upT); await be?.signOut(); } catch {}
  store.del('acctSeen', true); setUser(null);
  toast(L('已登出；資料仍然保留喺呢部機', 'Signed out. Data stays on this device'));
}
export async function deleteAccount(){
  if (!user || !be) return;
  if (!confirm(L('刪除帳戶會永久刪除雲端上嘅設定、常用地點同通勤紀錄（呢部機嘅資料保留）。確定刪除？', 'Delete your account? Cloud settings, places and history are deleted permanently (this device keeps its copy).'))) return;
  try { await be.remove(user); store.del(WHO, true); store.del('acctSeen', true); setUser(null); toast(L('帳戶已刪除', 'Account deleted')); }
  catch { toast(L('刪除唔到，請再試', 'Could not delete. Please try again')); }
}

/* ---------- 設定頁卡片 ---------- */
const APPLE = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.4 12.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.2 2.6 1.3-.1 1.8-.8 3.3-.8 1.6 0 2 .8 3.4.8 1.4 0 2.3-1.3 3.1-2.5 1-1.4 1.4-2.8 1.4-2.9 0 0-2.7-1-2.7-4.1zM13.9 5c.7-.9 1.2-2 1-3.2-1 0-2.3.7-3 1.6-.7.8-1.2 2-1.1 3.1 1.2.1 2.3-.6 3.1-1.5z"/></svg>';
const GOOGLE = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5c-.3 1.5-1.1 2.7-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1C3.3 21.3 7.4 24 12 24z"/><path fill="#FBBC05" d="M5.3 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3V6.6H1.3C.5 8.2 0 10 0 12s.5 3.8 1.3 5.4l4-3.1z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4C17.9 1.2 15.2 0 12 0 7.4 0 3.3 2.7 1.3 6.6l4 3.1c.9-2.8 3.6-4.9 6.7-4.9z"/></svg>';
export function accountHtml(){
  if (!enabled()) return '';
  if (pending()) {
    const w = store.get(WHO, null) || {}, nm = w.n || w.e || L('你嘅帳戶', 'Your account');
    return `<div class="acct in">
    <span class="acct-av" aria-hidden="true">${w.n || w.e ? esc(nm.charAt(0).toUpperCase()) : '·'}</span>
    <div class="acct-t"><b>${esc(nm)}</b><small>${!w.n && !w.e ? L('檢查緊登入狀態…', 'Checking sign-in…') : failed ? L('已登入 · 暫時連唔到，有網絡會自動同步', 'Signed in · Offline, will sync when connected') : L('已登入 · 連接緊…', 'Signed in · Connecting…')}</small></div></div>`;
  }
  if (!user) return `<div class="acct">
    <div class="acct-t"><b>${expired ? L('登入過期咗，請再登入一次', 'Your sign-in expired. Please sign in again') : L('登入帳戶', 'Sign in')}</b><small>${expired ? L('你喺呢部機嘅地點同設定仲喺度。', 'Your places and settings are still on this device.') : L('換手機、用平板都記住你嘅常用地點、樓層、常用路線同設定。唔登入都照用得。', 'Keep your places, floors, pinned routes and settings across devices. Optional.')}</small></div>
    ${PROVIDERS?.apple !== false ? `<button class="acct-b apple" type="button" data-acct="apple">${APPLE}<span>${L('用 Apple 登入', 'Sign in with Apple')}</span></button>` : ''}
    ${PROVIDERS?.google !== false ? (useGis()
      ? `<div id="gsiBtn" class="gsi-wrap"></div><button class="acct-b google" id="gsiFallback" type="button" data-acct="google" hidden>${GOOGLE}<span>${L('用 Google 登入', 'Sign in with Google')}</span></button>`
      : `<button class="acct-b google" type="button" data-acct="google">${GOOGLE}<span>${L('用 Google 登入', 'Sign in with Google')}</span></button>`) : ''}
    <small class="acct-p">${L('只會儲存你喺 app 入面嘅設定；只有你登入先睇到，隨時可以刪除。', 'Only your in-app settings are stored, visible only to you, deletable any time.')}</small></div>`;
  const name = (user.displayName || '').trim() || (user.email || '').trim() || L('已登入', 'Signed in');
  return `<div class="acct in">
    <span class="acct-av" aria-hidden="true">${esc(name.charAt(0).toUpperCase() || '?')}</span>
    <div class="acct-t"><b>${esc(name)}</b><small>${user.email && user.displayName ? esc(user.email) + ' · ' : ''}${lastSync ? L(`已同步 ${hhmm(lastSync)}`, `Synced ${hhmm(lastSync)}`) : L('同步緊…', 'Syncing…')}</small></div>
    <div class="acct-x"><button class="btn-d sm" type="button" data-acct="out">${L('登出', 'Sign out')}</button><button class="btn-d sm danger" type="button" data-acct="del">${L('刪除帳戶', 'Delete account')}</button></div></div>`;
}
export function onAccountClick(e){
  const b = e.target.closest('[data-acct]'); if (!b) return false;
  const a = b.dataset.acct;
  if (a === 'apple' || a === 'google') { b.disabled = true; signIn(a).finally(() => { b.disabled = false; }); }
  else if (a === 'out') signOut();
  else if (a === 'del') deleteAccount();
  return true;
}
