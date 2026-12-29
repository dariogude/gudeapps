/* GUDE Apps – Kontowechsel und reine Lesecaches.
   Keine Änderungen an Listen, Lernständen, Entwürfen oder Cloud-Daten. */
window.GudeSession = (() => {
  'use strict';
  let account = null;
  let ended = false;
  const current = id => !!id && !ended && account === id;

  // Die Fitness-App schreibt erst zum Server. Der Snapshot ist nur eine Kopie.
  // Den alten, keinem Konto zuordenbaren Eintrag nie als Fallback verwenden.
  async function snapshot(id, mode, value) {
    if (!id) return null;
    const key = 'snapshot:' + id;
    let db;
    try {
      db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('fitnessplanner', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => {
          req.onsuccess = () => req.result.close();
          reject(new Error('IndexedDB blockiert'));
        };
      });
      if (mode !== 'forget' && !current(id)) return null;
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('kv', mode === 'read' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('kv');
        let request;
        if (mode === 'read') request = store.get(key);
        if (mode === 'save') {
          store.put(value, key);
          store.delete('snapshot'); // nur zusammen mit einer erfolgreichen Aktualisierung
        }
        if (mode === 'forget') store.delete(key);
        tx.oncomplete = () => resolve(request?.result ?? null);
        tx.onabort = () => reject(tx.error);
      });
    } catch { return null; } // Die App bleibt online auch ohne IndexedDB nutzbar.
    finally { db?.close(); }
  }

  async function forget(id) {
    if (!id) return;
    try { localStorage.removeItem('gude.apps.' + id); } catch {}
    // Die Abmeldung soll auch bei blockiertem Gerätespeicher abschließen.
    await Promise.race([snapshot(id, 'forget'), new Promise(r => setTimeout(r, 1200))]);
  }

  // Eine angemeldete Seite gehört immer genau einem Konto. Bei einem Wechsel
  // auch offene Dialoge und laufende Ansichten vollständig neu initialisieren.
  function watch(auth, id) {
    if (!id || ended || current(id)) return;
    if (account) { end(); return; }
    account = id;
    function end(clearCache = true) {
      if (ended) return;
      ended = true;
      document.documentElement.style.visibility = 'hidden';
      const cleanup = clearCache ? forget(account) : Promise.resolve();
      cleanup.finally(() => location.reload());
    }
    auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || (session && session.user.id !== id)) end();
    });
    // Bei Wiederherstellung aus dem Zurück-Cache können Tab-Ereignisse fehlen.
    addEventListener('pagehide', e => {
      if (e.persisted) document.documentElement.style.visibility = 'hidden';
    });
    addEventListener('pageshow', async e => {
      if (!e.persisted || ended) return;
      try {
        const { data, error } = await auth.getSession();
        if (error) return end(false);
        if (data.session?.user.id !== id) return end();
        if (!ended) document.documentElement.style.visibility = '';
      } catch { end(false); }
    });
  }

  return Object.freeze({
    watch, current, forget,
    readFitness: id => snapshot(id, 'read'),
    saveFitness: (id, value) => snapshot(id, 'save', value)
  });
})();
