/* GUDE Apps: versionierter Lernstand pro Konto und Sprache.
 * Lokale Daten bleiben verfügbar. Keine Überschreibung bei konkurrierenden Änderungen.
 * Die Sandbox erhält ausschließlich ihren Lernstand, niemals den Supabase-Client.
 */
'use strict';
window.createProgressSync = function ({client, uid, app, key, active, status, reload}) {
  const table = 'learning_progress', metaKey = key+'.sync', backupKey = key+'.conflict-backup';
  let raw = null, meta = {}, remote = null, running = null, timer = null, conflict = false, stopped = false, initialized = false, localOK = true;
  let unlock = null;
  const alive = () => !stopped && active();
  const valid = value => { try { const x=JSON.parse(value); return !!(x && typeof x==='object' && x.settings && typeof x.settings==='object' && x.cards && typeof x.cards==='object' && !Array.isArray(x.cards)); } catch { return false; } };
  const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))), b=>b.toString(16).padStart(2,'0')).join('');
  function display(kind, detail) { if (alive()) status(kind,detail); }
  function writeLocal(value) {
    raw=value;
    try { localStorage.setItem(key,value); localOK=true; }
    catch { localOK=false; display('error','Lokale Speicherung fehlgeschlagen. Lernstand bitte exportieren.'); }
  }
  async function mark(row, value) {
    const digestValue=await digest(value);
    if (!alive()) return;
    meta={revision:row.revision, hash:digestValue};
    try { localStorage.setItem(metaKey,JSON.stringify(meta)); } catch { /* Sicherer Abgleich beim nächsten Start anhand des Inhalts. */ }
  }
  async function readRemote() {
    const {data,error}=await client.from(table).select('state,revision,updated_at').eq('user_id',uid).eq('app_id',app).maybeSingle();
    if (error) throw Error('cloud read');
    if (data && !valid(data.state)) throw Error('invalid cloud state');
    return data;
  }
  function setConflict(row) { remote=row; conflict=true; display('conflict','Unterschiedliche Lernstände auf zwei Geräten. Beide bleiben erhalten.'); }
  function schedule(ms=200) { clearTimeout(timer); if (alive() && !conflict) timer=setTimeout(()=>void flush(),ms); }
  async function sync() {
    if (!alive() || conflict || !raw || !initialized) return false;
    const snapshot=raw;
    try {
      const row=await readRemote(); if(!alive()) return false;
      remote=row;
      if (row && row.state===snapshot) { await mark(row,snapshot); }
      else {
        // CAS: nur von der bekannten Revision aus speichern. Erstimport nur in eine leere Zeile.
        if (row && row.revision!==meta.revision) { setConflict(row); return false; }
        if (!row && meta.revision) { setConflict(null); return false; }
        const revision=crypto.randomUUID(), values={state:snapshot,revision,updated_at:new Date().toISOString()};
        let result;
        if(row) result=await client.from(table).update(values).eq('user_id',uid).eq('app_id',app).eq('revision',row.revision).select('revision').maybeSingle();
        else result=await client.from(table).insert({...values,user_id:uid,app_id:app}).select('revision').maybeSingle();
        if (!alive()) return false;
        if(result.error || !result.data) {
          const current=await readRemote(); if(!alive())return false;
          if(current && current.state===snapshot) await mark(current,snapshot); // z.B. Antwortverlust nach erfolgreichem Schreiben
          else if ((current?.revision||null)!==(row?.revision||null)) {setConflict(current);return false;}
          else throw Error('cloud write');
        } else await mark(result.data,snapshot);
      }
      if (!alive())return false;
      if(raw!==snapshot) {schedule(0);return false;}
      display('ok',localOK?'Lernstand in der Cloud gesichert.':'Cloud gesichert, lokaler Speicher nicht verfügbar.');return true;
    } catch { display('error',localOK?'Cloud-Sicherung ausstehend. Lernstand bleibt lokal gespeichert.':'Cloud und lokaler Speicher nicht verfügbar. Bitte Backup exportieren.');schedule(15000);return false; }
  }
  async function flush() {
    clearTimeout(timer);
    if(!alive()||conflict)return false;
    if(running) {await running; if(!alive()||conflict)return false; if(running)return running;}
    running=sync();
    try{return await running;}finally{running=null;}
  }
  async function init() {
    // Zwei Tabs auf demselben Gerät dürfen nicht konkurrierend in denselben lokalen Cache schreiben.
    if(navigator.locks) {
      const acquired=await new Promise(resolve=>navigator.locks.request(key,{ifAvailable:true},lock=>{
        resolve(!!lock); if(lock)return new Promise(done=>{unlock=done;});
      }).catch(()=>resolve(false)));
      if(!acquired)throw Error('already open');
    }
    raw=localStorage.getItem(key);
    if(raw && !valid(raw))throw Error('invalid local state');
    try{meta=JSON.parse(localStorage.getItem(metaKey)||'{}')||{};}catch{meta={};}
    try{
      const row=await readRemote(); if(!alive())throw Error('signed out');
      remote=row;
      if(row) {
        if(!raw || raw===row.state || (meta.hash && await digest(raw)===meta.hash)) {
          if(!alive())throw Error('signed out');
          if(raw!==row.state)writeLocal(row.state);
          await mark(row,row.state);display('ok','Cloud-Lernstand geladen.');
        } else if(row.revision!==meta.revision) setConflict(row);
      } else if(raw && meta.revision) setConflict(null);
      initialized=true;
      if(raw&&!conflict&&(!row||row.state!==raw))void flush();
    } catch(e) {
      if(!alive()||!raw)throw e; // Kein leeres Konto vortäuschen, wenn die Cloud noch nicht geprüft werden konnte.
      initialized=true; display('error','Cloud derzeit nicht erreichbar. Lokaler Lernstand wird verwendet.');schedule(15000);
    }
    return raw;
  }
  function save(value) {
    if(!alive()||!valid(value))return;
    if(value===raw)return;
    writeLocal(value);
    if(!conflict){display('pending','Lernstand wird synchronisiert …');schedule();}
  }
  function backup(value) {
    if(!value)return;
    // Eine Konfliktkopie bleibt unabhängig vom aktiven Lernstand erhalten.
    localStorage.setItem(backupKey,value);
  }
  function download(value, label) {
    if(!value)return;
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([value],{type:'application/json'}));
    a.download=app+'-'+label+'-'+new Date().toISOString().slice(0,10)+'.json';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1500);
  }
  async function resolve(useCloud) {
    if(!alive()||!conflict)return;
    try {
      const row=await readRemote();if(!alive())return;
      if((row?.revision||null)!==(remote?.revision||null)){setConflict(row);return;}
      if(useCloud) {
        if(!row)return;
        backup(raw);writeLocal(row.state);if(!localOK)throw Error('local write');await mark(row,row.state);
        if(alive())reload();
      } else {
        backup(row?.state);
        if(row)await mark(row,row.state);else{meta={};localStorage.removeItem(metaKey);}
        conflict=false;display('pending','Gewählter Lernstand wird gesichert …');await flush();
      }
    } catch {display('conflict','Sicherung oder Verbindung fehlgeschlagen. Beide Stände bleiben unverändert.');}
  }
  function onOnline(){if(alive()&&raw&&!conflict)void flush();}
  function onVisible(){onOnline();}
  addEventListener('online',onOnline);document.addEventListener('visibilitychange',onVisible);
  function stop(){stopped=true;clearTimeout(timer);removeEventListener('online',onOnline);document.removeEventListener('visibilitychange',onVisible);if(unlock)unlock();}
  return {init,save,flush,stop,resolve,exportLocal:()=>download(raw,'lokal'),exportCloud:()=>download(remote?.state,'cloud'),hasCloud:()=>!!remote};
};
