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
  const valid = value => { try { const x=JSON.parse(value); return !!(x && typeof x==='object' && x.settings && typeof x.settings==='object' && !Array.isArray(x.settings) && x.cards && typeof x.cards==='object' && !Array.isArray(x.cards)); } catch { return false; } };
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
    meta={revision:row.revision, hash:digestValue, material:row.material||null};
    try { localStorage.setItem(metaKey,JSON.stringify(meta)); } catch { /* Sicherer Abgleich beim nächsten Start anhand des Inhalts. */ }
  }
  // A revision can only stand in for the exact local copy that was acknowledged.
  // Never reuse a dirty local snapshot as the base for a partial write.
  let loaded=false, firstPending=0;
  const object=x=>x!==null && typeof x==='object' && !Array.isArray(x);
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  function same(a,b){
    if(a===b)return true;
    if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length && keys.every(k=>own(b,k)&&same(a[k],b[k]));
  }
  const equivalent=(a,b)=>a===b || !!(a&&b&&same(JSON.parse(a),JSON.parse(b)));
  const material=['custom','packs','forms','lessons','satzbau'];
  // If a snapshot loses stored data, keep both versions until the user chooses.
  function needsChoice(old,next){
    if(Object.keys(old).some(k=>!own(next,k)))return true;
    const indexed=['cards','notes','days','netzDone','lessonsDone','formsDone','satzbauDone','hoerDone'];
    if(indexed.some(k=>object(old[k])&&(!object(next[k])||Object.keys(old[k]).some(id=>!own(next[k],id)||next[k][id]==null&&old[k][id]!=null))))return true;
    // Both trainers keep the latest 5,000 reviews when opening a saved session.
    if(Array.isArray(old.log)&&(!Array.isArray(next.log)||next.log.length<Math.min(5000,old.log.length)))return true;
    if(['lessonLog','formLog','satzbauLog','hoeren','hoerLog'].some(k=>Array.isArray(old[k])&&old[k].length&&(!Array.isArray(next[k])||!next[k].length)))return true;
    if(['netze','netzLog'].some(k=>Array.isArray(old[k])&&old[k].length&&(!Array.isArray(next[k])||!next[k].length)))return true;
    return material.some(k=>{
      if(!Array.isArray(old[k])||!old[k].length)return false;
      if(!Array.isArray(next[k])||next[k].length<old[k].length)return true;
      const ids=new Set(next[k].map(x=>x?.id));
      return old[k].some(x=>x?.id&&!ids.has(x.id));
    });
  }
  function delta(old,next){
    // Imports, format changes and deliberate removals use the original full CAS route.
    if([...material,'v','created'].some(k=>!same(old[k],next[k])))return null;
    const fields=Object.create(null),cards=Object.create(null);
    let tail=[];
    for(const k of Object.keys(next)){
      if(k==='cards'){
        for(const [id,value] of Object.entries(next.cards)){
          if(!object(value))return null;
          if(!same(old.cards[id],value))cards[id]=value;
        }
      } else if(k==='log'&&Array.isArray(next.log)&&Array.isArray(old.log)&&next.log.length>=old.log.length&&old.log.every((x,i)=>same(x,next.log[i]))){
        tail=next.log.slice(old.log.length);
      } else if(!same(old[k],next[k]))fields[k]=next[k];
    }
    return {p_fields:fields,p_cards:cards,p_tail:tail};
  }
  async function readRemote(known=null,local=null){
    if(client.rpc){
      const {data,error}=await client.rpc('gude_learning_read_v2',{p_owner:uid,p_app:app,p_known:known,p_material:known&&meta.material||null});
      if(!error){
        if(data===null)return null;
        let state=data.state;
        if(data.unchanged===true){
          if(!known||!local||data.revision!==known)throw Error('Stale cache');
          state=local;
        }else if(data.reuse===true){
          if(!known||!local||!meta.material||data.material!==meta.material||!valid(state))throw Error('Stale imports');
          const base=JSON.parse(local),next=JSON.parse(state);
          for(const k of material)if(own(base,k))next[k]=base[k];
          state=JSON.stringify(next);
        }
        if(!data.revision||!valid(state))throw Error('invalid cloud state');
        return {revision:data.revision,state,material:data.material};
      }
      if(error.code!=='PGRST202')throw Error('cloud read');
    }
    const {data,error}=await client.from(table).select('state,revision,updated_at').eq('user_id',uid).eq('app_id',app).maybeSingle();
    if(error)throw Error('cloud read');
    if(data&&(!data.revision||!valid(data.state)))throw Error('invalid cloud state');
    return data;
  }
  function setConflict(row){
    remote=row; conflict=true; clearTimeout(timer);
    display('conflict','Abweichende Lernstände. Beide bleiben erhalten. Bitte vor der Auswahl prüfen.');
    return false;
  }
  function schedule(ms){
    clearTimeout(timer);
    if(!alive()||conflict)return;
    if(ms===undefined){
      if(!firstPending)firstPending=Date.now();
      ms=Math.min(2500,Math.max(0,12000-(Date.now()-firstPending)));
    }
    timer=setTimeout(()=>void flush(),ms);
  }
  function synced(){
    display(localOK?'ok':'error',localOK?'Lernstand in der Cloud gesichert.':'Cloud gesichert, lokaler Speicher nicht verfügbar.');
  }
  async function send(row,snapshot,patch){
    if(row&&patch&&client.rpc){
      const {data,error}=await client.rpc('gude_learning_patch_v2',{
        p_owner:uid,p_app:app,p_expected:row.revision,...patch
      });
      if(!error)return typeof data==='string'&&data?data:null;
      if(error.code!=='PGRST202')return null;
    }
    if(!alive())return null;
    const values={state:snapshot,revision:crypto.randomUUID(),updated_at:new Date().toISOString()};
    const q=row?client.from(table).update(values).eq('user_id',uid).eq('app_id',app).eq('revision',row.revision)
      :client.from(table).insert({...values,user_id:uid,app_id:app});
    const result=await q.select('revision').maybeSingle();
    return !result.error&&result.data?.revision===values.revision?values.revision:null;
  }
  async function sync(force=false){
    try{
      while(alive()&&initialized&&!conflict&&raw){
        const snapshot=raw;firstPending=0;
        if(!loaded){
          const current=await readRemote();
          if(!alive())return false;
          remote=current;loaded=true;
        }
        const row=remote;
        if(row&&equivalent(row.state,snapshot)){
          if(row.state!==snapshot||row.revision!==meta.revision||!meta.hash)await mark(row,snapshot);
          remote={...row,state:snapshot};
        }else{
          if(!force&&(row?.revision||null)!==(meta.revision||null))return setConflict(row);
          let patch=null;
          if(row&&!force){
            const old=JSON.parse(row.state),next=JSON.parse(snapshot);
            if(needsChoice(old,next))return setConflict(row);
            patch=delta(old,next);
          }
          force=false;
          let revision=await send(row,snapshot,patch);
          if(!alive())return false;
          if(!revision){
            // A lost response can mean a successful write. Never replay a log append on a new revision.
            const current=await readRemote();if(!alive())return false;
            if(current&&equivalent(current.state,snapshot))revision=current.revision;
            else if((current?.revision||null)!==(row?.revision||null))return setConflict(current);
            else throw Error('cloud write');
          }
          remote={revision,state:snapshot,material:patch?row.material:null};
          await mark(remote,snapshot);
        }
        if(!alive())return false;
        if(raw===snapshot){clearTimeout(timer);firstPending=0;synced();return true;}
      }
      return false;
    }catch{
      loaded=false;
      display('error',localOK?'Cloud-Sicherung ausstehend. Lernstand bleibt lokal gespeichert.':'Cloud und lokaler Speicher nicht verfügbar. Bitte Backup exportieren.');
      schedule(15000);return false;
    }
  }
  async function flush(){
    clearTimeout(timer);
    if(!alive()||conflict)return false;
    if(running)return running;
    running=sync();
    try{return await running;}finally{running=null;}
  }
  async function init(){
    if(navigator.locks){
      const acquired=await new Promise(resolve=>navigator.locks.request(key,{ifAvailable:true},lock=>{
        resolve(!!lock); if(lock)return new Promise(done=>{unlock=done;});
      }).catch(()=>resolve(false)));
      if(!acquired)throw Error('already open');
    }
    raw=localStorage.getItem(key);
    if(raw!==null&&!valid(raw))throw Error('invalid local state');
    try{meta=JSON.parse(localStorage.getItem(metaKey)||'{}')||{};}catch{meta={};}
    try{
      const clean=!!(raw&&meta.revision&&meta.hash&&await digest(raw)===meta.hash);
      if(!alive())throw Error('signed out');
      const row=await readRemote(clean?meta.revision:null,raw);
      if(!alive())throw Error('signed out');
      remote=row;loaded=true;
      if(row){
        if(!raw||equivalent(raw,row.state)||clean){
          if(raw&&raw!==row.state&&needsChoice(JSON.parse(raw),JSON.parse(row.state)))setConflict(row);
          else{
            if(raw!==row.state)writeLocal(row.state);
            await mark(row,row.state);synced();
          }
        }else if(row.revision!==meta.revision)setConflict(row);
      }else if(raw&&meta.revision)setConflict(null);
      initialized=true;
      if(raw&&!conflict&&(!row||row.state!==raw))void flush();
    }catch(e){
      if(!alive()||!raw)throw e;
      initialized=true;loaded=false;
      display('error','Cloud derzeit nicht erreichbar. Lokaler Lernstand wird verwendet.');schedule(15000);
    }
    return raw;
  }
  function save(value){
    if(!alive()||!initialized||!valid(value)||value===raw)return;
    writeLocal(value);
    if(!conflict){
      if(localOK)display('pending','Lernstand wird synchronisiert …');
      schedule(localOK?undefined:0);
    }
  }
  function backup(value) {
    if(!value)return;
    // Eine Konfliktkopie bleibt unabhängig vom aktiven Lernstand erhalten.
    const prior=localStorage.getItem(backupKey);
    if(prior && prior!==value)localStorage.setItem(backupKey+'.'+crypto.randomUUID(),prior);
    localStorage.setItem(backupKey,value);
  }
  function download(value, label) {
    if(!value)return;
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([value],{type:'application/json'}));
    a.download=app+'-'+label+'-'+new Date().toISOString().slice(0,10)+'.json';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1500);
  }
  async function resolve(useCloud){
    if(!alive()||!conflict)return;
    try{
      if(running)await running;
      if(!alive()||!conflict)return;
      const row=await readRemote();if(!alive())return;
      if((row?.revision||null)!==(remote?.revision||null))return setConflict(row);
      if(useCloud){
        if(!row)return;
        backup(raw);
        localStorage.setItem(key,row.state);
        raw=row.state;localOK=true;await mark(row,row.state);
        if(alive())reload();
      }else{
        backup(row?.state);
        remote=row;loaded=true;conflict=false;
        display('pending','Gewählter Lernstand wird gesichert …');
        running=sync(true);
        try{await running;}finally{running=null;}
      }
    }catch{conflict=true;display('conflict','Sicherung oder Verbindung fehlgeschlagen. Beide Stände bleiben erhalten.');}
  }
  function onOnline(){if(alive()&&raw&&!conflict)void flush();}
  function onVisible(){if(document.hidden||!loaded)onOnline();}
  addEventListener('online',onOnline);addEventListener('pagehide',onOnline);document.addEventListener('visibilitychange',onVisible);
  function stop(){
    stopped=true;clearTimeout(timer);removeEventListener('online',onOnline);removeEventListener('pagehide',onOnline);
    document.removeEventListener('visibilitychange',onVisible);if(unlock)unlock();
  }
  return {init,save,flush,stop,resolve,exportLocal:()=>download(raw,'lokal'),exportCloud:()=>download(remote?.state,'cloud'),hasCloud:()=>!!remote};
};
