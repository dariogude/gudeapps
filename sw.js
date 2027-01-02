/* GUDE Apps – ein Service Worker für Start-App und alle Teil-Apps (Scope = ganzer Ordner /gudeapps/)
   - Seiten (index.html der Apps) und shared/config.js: erst Netz, dann Cache → Updates kommen sofort an
   - Versionierte Bibliothek, Icons: aus dem Cache
   - Supabase und alle fremden Adressen: nie abfangen
   Neue App: Ordner in PRECACHE ergänzen und CACHE hochzählen (dann sofort offline verfügbar). */
importScripts('./shared/push-core-v1.js');
const CACHE = 'gude-apps-v29';
const PRECACHE = [
  './', './index.html', './manifest.webmanifest',
  './shared/push-core-v1.js', './shared/notifications-v1.js', './shared/notifications-v1.css',
  './shared/config.js', './shared/supabase-2.118.0.js', './shared/progress-sync-v1.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-192.png', './icons/icon-maskable-512.png',
  './icons/gude-wortmarke.webp', './icons/gude-wortmarke-dunkel.webp',
  './listen/logos/aldi.webp', './listen/logos/dm.webp', './listen/logos/edeka.webp', './listen/logos/lidl.webp', './listen/logos/metro.webp', './listen/logos/netto.webp', './listen/logos/rewe.webp',
  './kroatisch/', './kroatisch/trainer.html.txt', './kroatisch/aufbau.json',
  './vokabeln/', './vokabeln/trainer.html.txt', './vokabeln/aufbau.json',
  './calculator/', './calculator/altersvorsorgedepot.html.txt', './calculator/pendlerrechner.html.txt', './calculator/pace-rechner.html.txt', './calculator/spritrechner.html.txt', './calculator/octavia.webp', './calculator/polo.webp', './calculator/sonstiges.webp',
  './WWM/WWM.html', './kochbuch/', './fitness/', './listen/', './spiele/', './spiele/flip7.html.txt', './spiele/counter.html.txt', './spiele/qwirkle.html.txt', './spiele/cascadia.html.txt', './spiele/kopfnuss.html.txt', './spiele/maulwurf.html.txt', './spiele/zaubermaler.html.txt'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(PRECACHE.map(u => c.add(u).catch(() => {}))))   // eine fehlende Datei bricht nichts ab
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('gude-apps-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
const keep = (req, res) => {
  if (res.ok && !res.redirected){ const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
  return res;
};
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;     // Supabase, CDNs: nie abfangen
  const scope = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scope)) return;                                 // andere Repos (z. B. /Kochbuch/) nicht anfassen
  const p = url.pathname;
  const networkFirst = req.mode === 'navigate' || p.endsWith('/') || p.endsWith('.html') || p.endsWith('.webmanifest') || p.endsWith('/config.js') || p.endsWith('/progress-sync-v1.js') || p.endsWith('.html.txt') || p.endsWith('/aufbau.json');
  if (networkFirst){
    e.respondWith(fetch(req).then(res => keep(req, res))
      .catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match('./'))));
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => keep(req, res))));
});

/* Freigegebene Ziele bleiben im App-Scope. Nutzdaten enthalten nur Kennungen. */
self.addEventListener('push',event=>{
  event.waitUntil((async()=>{
    let p;
    try{p=event.data?.json();}catch{return;}
    if(p?.v!==1 || !Array.isArray(p.codes) || !p.device || !Number.isFinite(p.until) || p.until<Date.now())return;
    if(await GudePush.binding(self.registration.scope)!==p.device)return;
    const msg=GudePush.message(p.codes);
    if(!msg)return;
    await self.registration.showNotification(msg.title,{
      body:msg.body, icon:'./icons/icon-192.png', lang:'de',
      tag:'gude-'+p.codes.join('-'), data:{codes:p.codes,device:p.device}
    });
  })());
});
self.addEventListener('notificationclick',event=>{
  const data=event.notification.data;
  event.notification.close();
  event.waitUntil((async()=>{
    const same=data?.device && data.device===await GudePush.binding(self.registration.scope);
    const msg=same && Array.isArray(data.codes) && GudePush.message(data.codes);
    const href=new URL(msg?.path||'./',self.registration.scope).href;
    const open=await self.clients.matchAll({type:'window'});
    const tab=open.find(x=>x.url===href);
    if(tab) return tab.focus();
    return self.clients.openWindow(href);
  })());
});
