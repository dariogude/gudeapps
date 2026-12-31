// Isolierter Versandtest mit lokalen Attrappen, ohne Netzwerk oder echte Abos.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const path=require('node:path'),{test}=require('node:test');
const src=fs.readFileSync(path.join(__dirname,'../_push/gude-reminders/index.ts'),'utf8');
const code=require('node:module').stripTypeScriptTypes(src.replace(/^import webpush from .+;$/m,''));
const events=[], vapid={publicKey:'public',privateKey:'private'};
let grant,handler,answer;
const ctx=vm.createContext({
  URL,Headers,Response,AbortSignal,
  Deno:{env:{get:k=>k==='SUPABASE_URL'?'https://db.invalid':'test'},serve:f=>handler=f},
  webpush:{generateVAPIDKeys:()=>vapid,generateRequestDetails:(sub,payload,opts)=>{
    assert.deepEqual(Object.keys(JSON.parse(payload)).sort(),['codes','device','until','v']);
    assert.equal(opts.TTL,900);
    return {headers:{},body:new Uint8Array([0])};
  }},
  fetch:async(url,params)=>{
    events.push(url);
    if(url.endsWith('/gude_push_claim'))return Response.json(grant);
    if(url.endsWith('/gude_push_finish')){answer=JSON.parse(params.body).p_result;return Response.json(true);}
    assert.equal(params.redirect,'error');
    return new Response(null,{status:Number(url.split('/').pop())});
  }
});
vm.runInContext(code,ctx);
const go=(ticket='00000000-0000-0000-0000-000000000001')=>handler(new Request('https://test.invalid/',{method:'POST',headers:{'x-gude-ticket':ticket}}));
test('Ohne Ticket oder Freigabe kein Versand',async()=>{
  assert.equal((await go('')).status,403);assert.equal(events.length,0);
  grant=null; assert.equal((await go()).status,403); assert.equal(events.length,1);
});
test('Initialisierung ohne echte Testnachricht',async()=>{
  events.length=0;grant={init:true};assert.equal((await go()).status,204);
  assert.deepEqual(answer,vapid);assert.equal(events.length,2);
});
test('Erfolg, abgelaufene Abos, temporäre Fehler und ungültige Ziele unterscheiden',async()=>{
  events.length=0;
  grant={vapid,outbox:[201,410,429,403,503,0].map(n=>({id:String(n),codes:['rice'],
    subscription:{endpoint:n?'https://fcm.googleapis.com/fcm/send/'+n:'https://test.invalid/'}}))};
  assert.equal((await go()).status,204);assert.equal(events.length,7);
  assert.deepEqual(answer.map(x=>x.status),['sent','expired','retry','failed','retry','failed']);
});
