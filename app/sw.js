// Offline use of the installed app: the page and its files come from the network when possible (so a new version
// shows up at once) and from the cache otherwise. Logs never pass through here – they are read from disk.
// one cache per scope: the app and anything else served below it (pull request previews) keep their own caches
const CACHE = `logbuch-__VERSION__@${self.registration.scope}`;
const FILES = ['./', './index.html', './app.js', './app.css', './icon.svg', './icon-maskable.svg', './manifest.webmanifest',
  // the examples of the start page, so "Try an example" works offline too
  './examples/gateway.log', './examples/gateway.config.json', './examples/mixed.log'];

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k.startsWith('logbuch-') && (k.endsWith(`@${self.registration.scope}`) || !k.includes('@'))).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (ev) => {
  const url = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || url.origin !== location.origin) return;
  ev.respondWith(fetch(ev.request).then((res) => {
    if (res.ok && FILES.some((f) => new URL(f, self.registration.scope).pathname === url.pathname)) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(ev.request, copy));
    }
    return res;
  }).catch(() => caches.match(ev.request, { ignoreSearch: true }).then((r) => r ?? caches.match('./index.html'))));
});
