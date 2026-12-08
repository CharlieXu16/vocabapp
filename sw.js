// Service worker: works offline, serves chapter files/covers at _blob/<id> from IndexedDB.
const VERSION = 'v70';
const SHELL = `shell-${VERSION}`, DATA = 'data-v3', RUNTIME = 'runtime-v1';
const SHELL_FILES = ['./', 'index.html', 'app.js', 'core.js', 'i18n.js', 'platform.js', 'config.js', 'lib/jszip.min.js', 'lib/anthropic.mjs', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if ((k.startsWith('shell-') && k !== SHELL) || (k.startsWith('data-') && k !== DATA)) await caches.delete(k);
    await self.clients.claim();
  })());
});

function idb() {
  return new Promise((res, rej) => { const r = indexedDB.open('vocabapp'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
function idbGet(store, key) {
  return idb().then((d) => new Promise((res, rej) => {
    if (!d.objectStoreNames.contains(store)) return res(undefined);
    const r = d.transaction(store, 'readonly').objectStore(store).get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
}
function idbPut(store, key, val) {
  return idb().then((d) => new Promise((res, rej) => {
    const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(val, key); t.oncomplete = () => res(); t.onerror = () => rej(t.error);
  }));
}
async function serveBlob(id) {
  const b = await idbGet('blobs', id).catch(() => null);
  if (b) return new Response(b, { headers: { 'content-type': b.type || 'application/octet-stream' } });
  const cloud = await idbGet('meta', 'cloud').catch(() => null);
  if (cloud?.token) {
    const r = await fetch(`${cloud.url}/storage/v1/object/authenticated/assets/${cloud.uid}/${id}`, { headers: { apikey: cloud.key, authorization: 'Bearer ' + cloud.token } }).catch(() => null);
    if (r && r.ok) { const blob = await r.blob(); idbPut('blobs', id, blob).catch(() => {}); return new Response(blob, { headers: { 'content-type': blob.type || 'application/octet-stream' } }); }
  }
  return new Response('Not on this device yet', { status: 404 });
}

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) {
    const m = u.pathname.match(/\/_blob\/([A-Za-z0-9_-]+)$/);
    if (m) { e.respondWith(serveBlob(m[1])); return; }
    if (u.pathname.includes('/data/')) {
      // dictionaries: download once, then always from this device
      e.respondWith(caches.open(DATA).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
      return;
    }
    // app files: newest when online, cached copy when offline
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(SHELL).then((c) => c.put(e.request, copy)); } return r; }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
    return;
  }
  if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    e.respondWith(caches.open(RUNTIME).then(async (c) => {
      const hit = await c.match(e.request);
      const net = fetch(e.request).then((r) => { if (r.ok || r.type === 'opaque') c.put(e.request, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
  }
});
