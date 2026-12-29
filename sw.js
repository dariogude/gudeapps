/* GUDE Apps – ein Service Worker für Start-App und alle Teil-Apps (Scope = ganzer Ordner /gudeapps/)
   - Seiten (index.html der Apps) und shared/config.js: erst Netz, dann Cache → Updates kommen sofort an
   - Versionierte Bibliothek, Icons: aus dem Cache
   - Supabase und alle fremden Adressen: nie abfangen
   Neue App: Ordner in PRECACHE ergänzen und CACHE hochzählen (dann sofort offline verfügbar). */
const CACHE = 'gude-apps-v14';
const PRECACHE = [
  './', './index.html', './manifest.webmanifest',
  './shared/config.js', './shared/session.js', './shared/supabase-2.118.0.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-192.png', './icons/icon-maskable-512.png',
  './icons/gude-wortmarke.webp', './icons/gude-wortmarke-dunkel.webp',
  './listen/logos/aldi.webp', './listen/logos/dm.webp', './listen/logos/edeka.webp', './listen/logos/lidl.webp', './listen/logos/metro.webp', './listen/logos/netto.webp', './listen/logos/rewe.webp',
  './kroatisch/', './kroatisch/trainer.html.txt', './kroatisch/aufbau.json',
  './vokabeln/', './vokabeln/trainer.html.txt', './vokabeln/aufbau.json',
  './kochbuch/', './fitness/', './listen/', './spiele/', './spiele/flip7.html.txt', './spiele/counter.html.txt', './spiele/qwirkle.html.txt', './spiele/cascadia.html.txt', './spiele/kopfnuss.html.txt', './spiele/maulwurf.html.txt'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(PRECACHE.map(u => {
      // Bei einem unvollständigen Update den bisherigen Worker weiterverwenden.
      const essential = u.startsWith('./shared/') || u.endsWith('/');
      return essential ? c.add(u) : c.add(u).catch(() => {});
    })))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('gude-apps-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
const keep = (req, res) => {
  // Keine URL-Parameter (etwa Anmeldecodes) und keine privaten Antworten persistieren.
  if (res.ok && !res.redirected && !new URL(req.url).search &&
      !/no-store|private/i.test(res.headers.get('Cache-Control') || '')){
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
  }
  return res;
};
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || req.headers.has('authorization')) return;     // Supabase, CDNs: nie abfangen
  const scope = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scope)) return;                                 // andere Repos (z. B. /Kochbuch/) nicht anfassen
  const p = url.pathname;
  const networkFirst = req.mode === 'navigate' || p.endsWith('/') || p.endsWith('.html') || p.endsWith('.webmanifest') || p.endsWith('/config.js') || p.endsWith('/session.js') || p.endsWith('.html.txt') || p.endsWith('/aufbau.json');
  if (networkFirst){
    e.respondWith(fetch(req).then(res => keep(req, res))
      .catch(() => caches.open(CACHE).then(async c => {
        const hit = await c.match(req, { ignoreSearch: true });
        return hit || (req.mode === 'navigate' ? c.match('./') : Response.error());
      })));
    return;
  }
  e.respondWith(caches.open(CACHE).then(c => c.match(req)).then(hit => hit || fetch(req).then(res => keep(req, res))));
});
