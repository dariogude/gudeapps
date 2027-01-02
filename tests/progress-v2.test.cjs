'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const assert=require('node:assert/strict'),{test}=require('node:test'),{webcrypto:crypto}=require('node:crypto');
const src=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const read=s=>JSON.parse(s);
const clone=o=>read(JSON.stringify(o));
const fixture=()=>({v:3,created:123,settings:{decks:['x','y'],newPerDay:6},cards:{x:{due:34}},days:{},
  notes:{x:{mn:'Bleibt erhalten'}},custom:Array.from({length:523},(_,i)=>({id:'mine-'+i,en:'riječ '+i,ex:'äöü čćš <&> 📝 '.repeat(24)})),
  packs:[{id:'y',name:'Beispiel'}],log:[[11,'x|p']],other:{unknown:true}});
function env(app){
  const events={},store=new Map(),notes=[],calls=[],timers=new Map();
  let tick=1,offline=false,lost=false,paused=false,release,failBackup=false,active=true;
  const db={revision:crypto.randomUUID(),state:JSON.stringify(fixture())};
  const client={
    from(table){
      assert.equal(table,'learning_progress');
      const filters={};let write;
      const q={eq(k,v){filters[k]=v;return q},select(){return q},update(v){write=v;return q},
        async maybeSingle(){
          calls.push({type:write?'full':'read'});
          assert.equal(filters.app_id,app);assert.equal(filters.user_id,'owner');
          if(offline)return {error:true};
          if(!write)return {data:clone(db)};
          if(filters.revision!==db.revision)return {data:null};
          Object.assign(db,write);return {data:{revision:db.revision}};
        }};
      return q;
    },
    async rpc(name,p){
      calls.push({type:name,p:clone(p)});
      assert.equal(p.p_owner,'owner');assert.equal(p.p_app,app);
      if(offline)return {error:true};
      if(name==='gude_learning_read_v2'){
        const body=read(db.state),keys=['custom','packs','forms','lessons','satzbau'];
        const material=require('node:crypto').createHash('sha256').update(JSON.stringify(keys.map(k=>body[k]))).digest('hex');
        const unchanged=!!p.p_material&&p.p_known===db.revision,reuse=!!p.p_known&&p.p_material===material;
        if(reuse)for(const k of keys)delete body[k];
        return {data:{revision:db.revision,material,unchanged,reuse,state:unchanged?null:reuse?JSON.stringify(body):db.state}};
      }
      assert.equal(name,'gude_learning_patch_v2');
      if(paused){paused=false;await new Promise(r=>release=r);}
      if(db.revision!==p.p_expected)return {data:null};
      const next={...read(db.state),...clone(p.p_fields)};
      Object.assign(next.cards,clone(p.p_cards));next.log.push(...clone(p.p_tail));
      db.state=JSON.stringify(Object.fromEntries(Object.entries(next).reverse()),null,1);db.revision=crypto.randomUUID();
      if(lost){lost=false;throw Error('response lost');}
      return {data:db.revision};
    }
  };
  function open(){
    const ctx={window:{},document:{addEventListener(n,f){events[n]=f},removeEventListener(){}},
      addEventListener(n,f){events[n]=f},removeEventListener(){},navigator:{},crypto,TextEncoder,
      localStorage:{getItem:k=>store.get(k)??null,setItem(k,v){if(failBackup&&k.includes('backup'))throw Error('quota');store.set(k,v)}},
      setTimeout(f,ms){timers.set(tick,{f,ms});return tick++},clearTimeout(k){timers.delete(k)}};
    vm.runInNewContext(src('shared/progress-sync-v1.js'),ctx);
    return ctx.window.createProgressSync({client,app,uid:'owner',key:'k',active:()=>active,status:k=>notes.push(k),reload(){}});
  }
  return {store,calls,db,open,notes,timers,events,offline(v){offline=v},failBackup(v){failBackup=v},
    pause(){paused=true},release(){release()},lose(){lost=true},logout(){active=false}};
}
const patchCalls=e=>e.calls.filter(c=>c.type==='gude_learning_patch_v2');
for(const app of ['vokabeln','kroatisch']){
  test(app+' – import stays on server, debounce, cache, late responses',async()=>{
    const e=env(app),a=e.open(),data=read(await a.init());
    const before=e.calls.length;await a.flush();assert.equal(e.calls.length,before);
    for(let i=1;i<=6;i++){
      data.cards.x.due=i;data.days.t={rv:i};data.log.push([12+i,'x|p']);a.save(JSON.stringify(data));
    }
    assert.equal(e.timers.size,1);assert.equal(e.calls.length,before);
    assert.deepEqual(read(e.store.get('k')),data);
    assert.equal(await a.flush(),true);
    assert.equal(e.calls.length,before+1);
    assert.deepEqual(read(e.db.state),data);
    const patch=patchCalls(e)[0].p,bytes=x=>Buffer.byteLength(JSON.stringify(x));
    assert.deepEqual(Object.keys(patch.p_fields),['days']);
    assert.equal(patch.p_tail.length,6);assert(!JSON.stringify(patch).includes('mine-'));
    assert(bytes(patch)<bytes(data)*0.01);
    console.log(app,'synthetic request bytes',bytes(patch),'full',bytes(data));
    a.stop();const b=e.open();assert.deepEqual(read(await b.init()),data);
    assert.equal(e.calls.at(-1).type,'gude_learning_read_v2');assert.equal(e.calls.at(-1).p.p_known,e.db.revision);
    data.cards.z={due:11};data.log.push([20,'z|p']);b.save(JSON.stringify(data));e.lose();assert.equal(await b.flush(),false);
    assert.equal(await b.flush(),true);assert.deepEqual(read(e.db.state),data);assert.equal(patchCalls(e).length,2);
    e.pause();data.cards.x.due=14;b.save(JSON.stringify(data));const written=b.flush();
    data.cards.x.due=15;data.log.push([21,'y|p']);b.save(JSON.stringify(data));e.release();
    await written;assert.deepEqual(read(e.db.state),data);
    data.log=data.log.slice(1);data.log.push([22,'z|r']);b.save(JSON.stringify(data));await b.flush();
    assert.deepEqual(read(e.db.state),data);assert.deepEqual(patchCalls(e).at(-1).p.p_fields.log,data.log);
    data.custom.push({id:'new',en:'one'});b.save(JSON.stringify(data));await b.flush();
    assert.equal(e.calls.at(-1).type,'full');assert.deepEqual(read(e.db.state),data);
  });
  test(app+' – only reuse verified imports, including across devices',async()=>{
    const e=env(app),a=e.open(),data=read(await a.init());a.stop();
    const meta=read(e.store.get('k.sync'));assert(meta.material);
    data.days.today={rv:1};e.db.revision=crypto.randomUUID();e.db.state=JSON.stringify(data);
    const b=e.open();assert.deepEqual(read(await b.init()),data);b.stop();
    assert.equal(e.calls.at(-1).p.p_material,meta.material);
    assert.equal(e.calls.at(-1).p.p_known,meta.revision);
    data.custom[0].en='Änderung';e.db.revision=crypto.randomUUID();e.db.state=JSON.stringify(data);
    const c=e.open();assert.deepEqual(read(await c.init()),data);c.stop();
    assert.notEqual(read(e.store.get('k.sync')).material,meta.material);
    const incomplete=clone(data);incomplete.custom=[];e.store.set('k',JSON.stringify(incomplete));
    const d=e.open();await d.init();assert.equal(await d.flush(),false);
    assert.equal(e.calls.at(-1).p.p_known,null);assert.equal(e.calls.at(-1).p.p_material,null);
    assert.equal(e.notes.at(-1),'conflict');assert.deepEqual(read(e.db.state),data);
    assert.equal(patchCalls(e).length,0);
  });
  test(app+' – CAS conflict, missing collections and backup failure',async()=>{
    const e=env(app),a=e.open(),data=read(await a.init());
    const local=clone(data);local.cards.x.due=99;
    data.notes.conflict='other';e.db.state=JSON.stringify(data);e.db.revision=crypto.randomUUID();
    a.save(JSON.stringify(local));assert.equal(await a.flush(),false);
    assert.equal(e.notes.at(-1),'conflict');assert.deepEqual(read(e.db.state),data);
    e.failBackup(true);await a.resolve(false);assert.deepEqual(read(e.db.state),data);
    e.failBackup(false);e.store.set('k.conflict-backup','previous');
    await a.resolve(false);assert.deepEqual(read(e.db.state),local);assert([...e.store.values()].includes('previous'));
    assert.deepEqual(read(e.store.get('k.conflict-backup')),data);
    for(const k of ['cards','custom','packs','notes','other']){
      const subset=clone(local);delete subset[k];
      if(k==='cards')subset.cards={};
      const d=env(app),s=d.open();await s.init();const before=d.db.state;
      s.save(JSON.stringify(subset));assert.equal(await s.flush(),false);assert.equal(d.db.state,before);
      assert.equal(d.notes.at(-1),'conflict');
    }
  });
  test(app+' – incomplete history in either direction requires a choice',async()=>{
    const e=env(app),a=e.open(),data=read(await a.init());
    data.days.today={rv:1};a.save(JSON.stringify(data));assert.equal(await a.flush(),true);
    const before=e.db.state;
    a.save(JSON.stringify({...data,days:{}}));assert.equal(await a.flush(),false);
    assert.equal(e.db.state,before);assert.equal(e.notes.at(-1),'conflict');a.stop();
    const d=env(app),b=d.open(),cached=await b.init();b.stop();
    d.db.state=JSON.stringify({...read(cached),log:[]});d.db.revision=crypto.randomUUID();
    const c=d.open();assert.equal(await c.init(),cached);assert.equal(d.notes.at(-1),'conflict');
    assert.equal(d.store.get('k'),cached);assert.equal(patchCalls(d).length,0);
  });
  test(app+' – offline dirty reopen, remote change, account exit',async()=>{
    const e=env(app);let a=e.open();const v=read(await a.init());v.days.t={rv:10};
    a.save(JSON.stringify(v));a.stop();a=e.open();e.offline(true);assert.deepEqual(read(await a.init()),v);
    e.offline(false);e.db.revision=crypto.randomUUID();const before=e.db.state;
    assert.equal(await a.flush(),false);assert.equal(e.db.state,before);assert.equal(e.notes.at(-1),'conflict');
    assert.deepEqual(read(e.store.get('k')),v);a.stop();
    const d=env(app),b=d.open();await b.init();b.save(JSON.stringify(v));d.logout();assert.equal(await b.flush(),false);
    assert.equal(patchCalls(d).length,0);
  });
}
test('hub – one request, cached offline view, crossed sessions ignored',async()=>{
  const code=src('index.html').split('async function loadApps(){')[1].split('async function showHome')[0];
  const ctx={session:{user:{id:'a'}},cacheKey:()=>'a-key',localStorage:{setItem(k,v){ctx.saved=v},getItem(){return ctx.saved}},sb:{},calls:0};
  ctx.sb.rpc=async n=>{assert.equal(n,'gude_hub_v2');ctx.calls++;return {data:{owner:'a',admin:false,has_admin:true,apps:[{id:'test'}]}}};
  vm.runInNewContext('async function loadApps(){'+code,ctx);
  await ctx.loadApps();assert.equal(ctx.calls,1);assert.equal(ctx.apps[0].id,'test');assert.equal(ctx.isAdmin,false);
  ctx.sb.rpc=async()=>({error:true});await ctx.loadApps();assert.equal(ctx.offline,true);
  ctx.sb.rpc=async()=>{ctx.session.user.id='b';return {data:{owner:'a',admin:true,has_admin:true,apps:[]}}};
  await ctx.loadApps();assert.equal(ctx.isAdmin,false);assert.equal(ctx.apps[0].id,'test');
});
