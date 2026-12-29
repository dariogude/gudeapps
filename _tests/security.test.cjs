// node --test _tests/security.test.cjs (Node 22+). Keine echten Nutzer oder Netzaufrufe.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const inline = folder => Array.from(read(folder+'index.html').matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/gi), m=>m[1]).join('\n');
const tick = () => new Promise(resolve => setImmediate(resolve));

function page(rows = new Map()) {
  const events = {}, elements = {};
  const element = key => elements[key] ??= {
    style:{}, classList:{add(){},remove(){},toggle(){}}, addEventListener(){}, insertAdjacentHTML(){}, focus(){}, querySelector(){return null}
  };
  const ctx = vm.createContext({
    document:{documentElement:element('html'), getElementById:element, querySelector:element,
      querySelectorAll:()=>[], addEventListener(){}},
    navigator:{}, history:{}, URL, console, clearTimeout, setTimeout:(f,t)=>setTimeout(f,t).unref(),
    location:{href:'https://test.invalid/gudeapps/',reload(){ctx.reloaded=true;}},
    addEventListener:(name, fn)=>{ (events[name] ??= []).push(fn); },
    localStorage:{removeItem:key=>rows.delete(key),setItem:(k,v)=>rows.set(k,v),getItem:k=>rows.get(k)},
    indexedDB:{open(){
      const req={result:{close(){},transaction(){
        const tx={objectStore:()=>({
          get:k=>({result:rows.get(k)}), put:(v,k)=>rows.set(k,v), delete:k=>rows.delete(k)
        })};
        queueMicrotask(()=>tx.oncomplete());
        return tx;
      }}};
      queueMicrotask(()=>req.onsuccess());
      return req;
    }}
  });
  ctx.window=ctx;
  const run = script => vm.runInContext(script,ctx);
  run(read('shared/session.js'));
  return {ctx, run, rows, element, events, session:ctx.GudeSession};
}

test('Alle App-Skripte kompilieren, das Sitzungsmodul ist Teil des Offline-Starts',()=>{
  for (const dir of ['','kochbuch/','fitness/','listen/','spiele/','vokabeln/','kroatisch/']) {
    new vm.Script(inline(dir),{filename:dir+'index.html'});
    if (inline(dir).includes('GudeSession.')) assert.match(read(dir+'index.html'),/shared\/session\.js/);
  }
  assert.match(read('sw.js'),/['"]\.\/shared\/session\.js['"]/);
});

test('Fitness liest nur eigene Kopien, kein Rückgriff auf Daten ohne Besitzer',async()=>{
  const rows=new Map([['snapshot','alt'],['snapshot:B','zweites Konto']]);
  const {session}=page(rows);
  session.watch({onAuthStateChange(){}},'A');
  assert.equal(await session.readFitness('A'),null);
  assert.equal(await session.readFitness('B'),null);
  assert.equal(rows.get('snapshot'),'alt');
  await session.saveFitness('A','eigene Kopie');
  assert.equal(await session.readFitness('A'),'eigene Kopie');
  assert.equal(rows.has('snapshot'),false);
  assert.equal(rows.get('snapshot:B'),'zweites Konto');
});

test('Kontoänderung im zweiten Tab sperrt alte Ansicht und verspätete Schreibvorgänge',async()=>{
  let notify;
  const {ctx,rows,session}=page();
  session.watch({onAuthStateChange(fn){notify=fn;}},'A');
  notify('TOKEN_REFRESHED',{user:{id:'A'}});
  assert.ok(session.current('A'));
  const pending=session.saveFitness('A','späte Antwort');
  notify('SIGNED_IN',{user:{id:'B'}});
  assert.equal(ctx.document.documentElement.style.visibility,'hidden');
  await pending; await tick();
  assert.ok(ctx.reloaded);
  assert.equal(rows.has('snapshot:A'),false);
});

test('Zurück-Cache prüft das Konto vor der Anzeige',async()=>{
  const {session,events,element,ctx}=page();
  let id='A';
  session.watch({onAuthStateChange(){},getSession:async()=>({data:{session:{user:{id}}}})},id);
  for (id of ['A','B']) {
    events.pagehide[0]({persisted:true});
    assert.equal(element('html').style.visibility,'hidden');
    await events.pageshow[0]({persisted:true});
    await tick();
    assert.equal(element('html').style.visibility,id==='A'?'':'hidden');
  }
  assert.ok(ctx.reloaded);
});

test('Supabase SDK mit lokalem Testtransport meldet ab, andere Konten und Lernstände bleiben',async()=>{
  const lib=vm.runInThisContext(read('shared/supabase-2.118.0.js')+';supabase');
  const client=lib.createClient('https://mock.invalid','local-test',{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:async url=>url.includes('/logout') ? new Response(null,{status:204}) :
      Response.json({user:{id:'A'},access_token:'dummy',expires_in:3600,token_type:'bearer',refresh_token:'dummy'})}
  });
  const result=await client.auth.signInWithPassword({email:'a@example.invalid',password:'local-test'});
  assert.equal(result.error,null);
  const {session,rows,ctx}=page();
  for(const key of ['snapshot:A','snapshot:B','gude.apps.A','gude.apps.B','gude.workwords.v1.A']) rows.set(key,'Test');
  session.watch(client.auth,result.data.user.id);
  await tick();
  assert.equal((await client.auth.signOut()).error,null);
  await tick();
  assert.ok(ctx.reloaded);
  assert.deepEqual([...rows.keys()],['snapshot:B','gude.apps.B','gude.workwords.v1.A']);
});

test('Kochbuch erhält Sonderzeichen, Tagesnotizen und Rezeptverweise',async()=>{
  const {run,element,ctx}=page();
  run(inline('kochbuch/'));
  const recipe={id:"r_'42",name:'Apfel & Birne',category:'Obst <frisch>',photo:'data:image/png;base64,AAAA'};
  ctx.recipe=recipe;
  run('State.recipes=[recipe];renderList()');
  const list=element('recipe-list').innerHTML;
  assert.ok(list.includes('Apfel &amp; Birne') && list.includes('Obst &lt;frisch&gt;'));
  assert.ok(list.includes('data-recipe="r_\'42"') && list.includes('openDetail(this.dataset.recipe)'));
  assert.ok(list.includes('url(&quot;data:image/png;base64,AAAA&quot;)'));
  const note='Treffen <15 Uhr> & Einkauf';
  run('DB={putPlan:async day=>window.saved=day};editDayNote(dateKey(gridDays()[1]))');
  element('note-modal-input').value=note;
  await run('saveNoteModal()');
  assert.equal(ctx.saved.note,note);
  assert.ok(element('plan-tbody').innerHTML.includes('Treffen &lt;15 Uhr&gt; &amp; Einkauf'));
});

test('Nur Kacheln innerhalb der Plattform öffnen',()=>{
  const {run}=page();
  run(inline(''));
  for(const id of ['kochbuch','listen','fitness','spiele','kroatisch','vokabeln'])
    assert.equal(run("appURL({id:'"+id+"'})"),'https://test.invalid/gudeapps/'+id+'/');
  assert.equal(run("appURL({url:'https://external.invalid/'})"),null);
  assert.equal(run("appURL({url:'../test/'})"),null);
});

test('Service Worker trennt App-Speicher von Anmeldeparametern und API-Anfragen',async()=>{
  const scope='https://test.invalid/gudeapps/', saved=[], handlers={};
  const cache={put:req=>saved.push(req.url),match:async()=>undefined};
  const worker=vm.createContext({
    self:{location:new URL(scope),registration:{scope},addEventListener:(name,fn)=>handlers[name]=fn},
    URL,Response,caches:{open:async()=>cache},fetch:async()=>new Response('lokal')
  });
  vm.runInContext(read('sw.js'),worker);
  async function load(url,headers={}){
    let result;
    handlers.fetch({request:new Request(url,{headers}),respondWith:p=>result=p});
    await result;
    return result;
  }
  assert.equal(await load('https://mock.invalid/rest/v1/'),undefined);
  assert.equal(await load(scope+'index.html',{Authorization:'dummy'}),undefined);
  await load(scope+'index.html?code=test');
  await load(scope+'shared/session.js');
  assert.deepEqual(saved,[scope+'shared/session.js']);
  for (const url of vm.runInContext('PRECACHE',worker)) {
    assert.ok(fs.existsSync(path.join(__dirname,'..',url,url.endsWith('/')?'index.html':'')),url);
  }
});

test('Gerätespeicher kann fehlen, ohne den Kontoschutz abzuschalten',async()=>{
  const {ctx,session}=page();
  delete ctx.indexedDB;
  session.watch({onAuthStateChange(){}},'A');
  await session.saveFitness('A','Test');
  assert.equal(await session.readFitness('A'),null);
  assert.ok(session.current('A'));
});

test('Fitness-Start lädt online und zeigt offline nur den Stand des aktiven Kontos',async()=>{
  const rows=new Map();
  async function start(id,online) {
    const {ctx,run}=page(rows);
    ctx.GUDE_APPS={supabaseUrl:'https://mock.invalid',supabaseKey:'local-test'};
    ctx.supabase={createClient:()=>({
      auth:{getSession:async()=>({data:{session:{user:{id}}}}),onAuthStateChange(){}},
      from(table){
        if(!online) throw new Error('Failed to fetch');
        const result={data:table==='workouts'?[{id:'one',name:'Plan '+id}]:[]};
        return {select:()=>({...result,eq:()=>result})};
      }
    })};
    run(inline('fitness/'));
    await tick();
    assert.equal(run('S.ready'),true);
    assert.equal(run('S.online'),online);
    return run('S.PLANS[0]?.name');
  }
  assert.equal(await start('A',true),'Plan A');
  assert.equal(await start('A',false),'Plan A');
  assert.equal(await start('B',false),undefined);
  assert.equal(await start('B',true),'Plan B');
  assert.equal(await start('A',false),'Plan A');
});

test('Startseite zeigt Fehler bei misslungener Abmeldung statt eines falschen Erfolgs',async()=>{
  const {ctx,run,element,session}=page();
  ctx.GUDE_APPS={supabaseUrl:'https://mock.invalid',supabaseKey:'local-test'};
  ctx.supabase={createClient:()=>({
    auth:{getSession:async()=>({data:{session:{user:{id:'A'}}}}),onAuthStateChange(){},
      signOut:async()=>({error:new Error('offline')})},
    rpc:async()=>({data:true}),
    from:()=>({select:()=>({eq:()=>({order:()=>({data:[{id:'fitness',name:'Fitness'}]})})})})
  })};
  run(inline(''));
  await tick();
  assert.ok(element('#board').innerHTML.includes('fitness/'));
  element('#acctBtn').onclick();
  await run("sheetHandler({target:{closest:()=>({dataset:{act:'logout'}})}})");
  assert.match(element('#toast').textContent,/Abmeldung fehlgeschlagen/);
  assert.ok(session.current('A'));
});
