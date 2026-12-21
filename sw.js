/* 現調ノート オフライン用 Service Worker
 * アプリ本体のファイルを端末に保存し、通信圏外でも起動できるようにします。
 * （調査データはここではなく IndexedDB に保存されます）
 */
const CACHE = 'gencho-app-v2.1.1';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'pdf.js', 'worker.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('gencho-app-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 端末に保存したファイルをすぐ使い、通信できれば裏で最新版に更新する
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    return (await net) || (req.mode === 'navigate' ? c.match('index.html') : Response.error());
  }));
});
