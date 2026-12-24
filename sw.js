// Lets the app open without internet. Bump VERSION whenever an app file changes, so installed copies update.
const VERSION = 'v16', CACHE = 'distortion-tcg-' + VERSION;
const FILES = ['./', 'index.html', 'styles.css', 'config.js', 'barcode.js', 'core.js', 'parse.js', 'store.js', 'app.js', 'invoice.js', 'counter.js', 'costs.js', 'market.js', 'prices.js', 'tiktok.js', 'coupons.js', 'acrylics.js', 'boot.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'vendor/supabase.js', 'vendor/xlsx.min.js', 'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'})))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('distortion-tcg-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url), same = u.origin === location.origin; if (r.method !== 'GET' || !same && !/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return;
  e.respondWith(caches.open(CACHE).then(async c => { const hit = await c.match(r, {ignoreSearch: same}), fresh = (same ? fetch(r.url, {cache: 'no-cache'}) : fetch(r)).then(x => { if (x.ok || x.type === 'opaque') c.put(r, x.clone()); return x; }).catch(() => hit); return hit || fresh; }));
});
