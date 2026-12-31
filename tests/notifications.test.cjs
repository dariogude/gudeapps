'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const assert=require('node:assert/strict'),{test}=require('node:test');
const src=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const scope='https://example.test/gudeapps/';
function base(){
  const storage=new Map();
  const c=vm.createContext({URL,Response,atob,addEventListener(){},setInterval(){},
    caches:{open:async()=>({put:(k,v)=>storage.set(k,v),match:k=>storage.get(k)?.clone(),delete:k=>storage.delete(k)})}});
  c.self=c.window=c;
  vm.runInContext(src('shared/push-core-v1.js'),c);
  return c;
}
test('Startseite und Kochbuch kompilieren, alle lokalen Skripte und Benachrichtigungsziele vorhanden',()=>{
  for(const file of ['index.html','kochbuch/index.html']){
    for(const [,attrs,body] of src(file).matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)){
      const url=attrs.match(/src="([^"]+)"/)?.[1];
      if(url){if(!url.includes('://'))assert.ok(src(path.join(path.dirname(file),url)).length);continue;}
      if(!attrs.includes('json'))new vm.Script(body);
    }
  }
  const c=base(),{rules,apps,message}=c.GudePush;
  assert.equal(Object.keys(rules).length,9);
  for(const [code,[app]] of Object.entries(rules)){
    assert.ok(src('_db/80_notifications.sql').includes(`('${code}','${app}',`));
    const file=apps[app][1].split('#')[0];
    assert.ok(src(file.endsWith('/')?file+'index.html':file).length);
  }
  assert.equal(message(['rice','chickpeas']).path,'kochbuch/#wochenplan');
  assert.match(message(['rice','chickpeas']).body,/12 Stunden/);
  assert.match(message(['english','croatian']).body,/Englisch und Kroatisch/);
  assert.equal(message(['shopping','training']).path,'./#erinnerungen');
  assert.equal(message(['constructor','missing']),null);
});
test('Service Worker verwirft veraltete und fremde Nachrichten und öffnet nur ein festes Ziel',async()=>{
  const c=base(),listeners={},shown=[],opened=[];
  c.importScripts=p=>assert.equal(p,'./shared/push-core-v1.js');
  c.addEventListener=(name,cb)=>listeners[name]=cb;
  c.registration={scope,showNotification:(title,opts)=>shown.push(opts)};
  c.clients={matchAll:async()=>[],openWindow:url=>opened.push(url)};
  vm.runInContext(src('sw.js'),c);
  function event(type,fields){
    let done;
    listeners[type]({...fields,waitUntil:p=>done=p});
    return done;
  }
  const packet={v:1,device:'a',until:Date.now()+10000,codes:['wwm']};
  const push=p=>event('push',{data:{json:()=>({...packet,...p})}});
  await push();
  await c.GudePush.binding(scope,'a');
  await push({device:'b'});await push({until:0});await push({codes:['unknown']});
  assert.equal(shown.length,0);
  await push({url:'https://example.invalid/'});
  assert.equal(shown.length,1);
  const notification={data:shown[0].data,close(){}};
  await event('notificationclick',{notification});
  assert.deepEqual(opened,[scope+'WWM/WWM.html']);
  await c.GudePush.binding(scope,null);
  await event('notificationclick',{notification});
  assert.equal(opened[1],scope);
});
function device(){
  const c=base(),calls=[],alerts=[];
  const pane={querySelectorAll:()=>[]},badge={},bell={querySelector:()=>badge,setAttribute(){}};
  const nodes={'#dueBell':bell,'#sheet':{scrollTop:0},'#reminders':pane,'#backdrop':{hidden:true}};
  const state={owner:'u',pub:'B'+'x'.repeat(86),device:null,
    rules:Object.entries(c.GudePush.rules).map(([code,[app]])=>({code,app,time:'20:30',enabled:false,due:false}))};
  let handle,sub=null,uid='u',requests=0;
  const reg={scope,active:true,getNotifications:async()=>[],pushManager:{
    getSubscription:async()=>sub,subscribe:async opts=>{
      assert.equal(opts.applicationServerKey.length,65);
      assert.equal(opts.userVisibleOnly,true);
      return sub={unsubscribe:async()=>{sub=null;},toJSON:()=>({endpoint:'test'})};
    }}};
  Object.assign(c,{
    location:{href:scope},history:{replaceState(){}},isSecureContext:true,PushManager:{},
    navigator:{serviceWorker:{getRegistration:async()=>reg}},
    document:{querySelector:s=>nodes[s],addEventListener(){}},
    Notification:{permission:'default',requestPermission:async()=>{requests++;return c.Notification.permission='granted';}}
  });
  const api={async rpc(fn,{cmd,args}){
    assert.equal(fn,'gude_notifications');
    calls.push(cmd);
    if(cmd==='rule')Object.assign(state.rules.find(r=>r.code===args.code),args,{due:args.enabled});
    if(cmd==='subscribe')state.device='id';
    if(cmd==='unsubscribe')state.device=null;
    if(cmd==='pause')state.rules.forEach(r=>r.enabled=false);
    return {data:structuredClone(state)};
  }};
  vm.runInContext(src('shared/notifications-v1.js'),c);
  const ui=c.createGudeNotifications({client:()=>api,user:()=>uid,toast:m=>alerts.push(m),
    openSheet:(title,html,cb)=>{handle=cb;pane.innerHTML=html;nodes['#backdrop'].hidden=false;}});
  return {c,ui,calls,pane,bell,badge,state,alerts,api,get requests(){return requests;},get sub(){return sub;},
    change:(rule,type,value)=>pane.onchange({target:{type,checked:value,value,dataset:{rule}}}),
    click:rem=>handle({target:{closest:()=>({dataset:{rem}})}}),
    switchUser:()=>uid='other'};
}
test('Opt-in für eigene Regeln und Uhrzeit, kein Browserdialog ohne Push-Klick',async()=>{
  const d=device();
  await d.ui.start();await d.ui.open();
  assert.equal(d.requests,0);assert.ok(d.bell.hidden);
  assert.equal(d.pane.innerHTML.match(/role="switch"/g).length,9);
  assert.doesNotMatch(d.pane.innerHTML,/checked/);
  await d.change('rice','checkbox',true);await d.change('rice','time','19:45');
  assert.equal(d.requests,0);assert.equal(d.badge.textContent,'1');
  assert.match(d.pane.innerHTML,/19:45/);assert.match(d.pane.innerHTML,/kochbuch\/#wochenplan/);
  await d.click('pause');assert.ok(d.bell.hidden);
  assert.deepEqual(d.calls,['read','read','rule','rule','pause']);
});
test('Push nur nach Klick, Test separat, Ausschalten entfernt Abo und Gerätebindung',async()=>{
  const d=device();await d.ui.open();await d.click('enable');
  assert.equal(d.requests,1);
  assert.equal(await d.c.GudePush.binding(scope),'id');
  assert.match(d.pane.innerHTML,/Test senden/);
  await d.click('test');await d.click('disable');
  assert.equal(await d.c.GudePush.binding(scope),undefined);
  assert.equal(d.sub,null);
  assert.deepEqual(d.calls,['read','subscribe','test','unsubscribe']);
});
test('Gerät blockiert oder Dienst inaktiv, ausschließlich erlaubte Regeln, Speichern bei Kontowechsel gesperrt',async()=>{
  const d=device();
  d.c.Notification.permission='denied';
  d.state.rules=d.state.rules.filter(r=>r.app==='fitness');
  await d.ui.open();
  assert.match(d.pane.innerHTML,/blockiert/);
  assert.doesNotMatch(d.pane.innerHTML,/Reis einweichen|Push aktivieren/);
  assert.match(d.pane.innerHTML,/Training heute/);
  d.state.pub=null;await d.ui.open();
  assert.match(d.pane.innerHTML,/noch nicht verfügbar/);
  d.switchUser();await d.change('training','checkbox',true);
  assert.deepEqual(d.calls,['read','read']);
  d.ui.reset();await d.ui.open();
  assert.match(d.pane.innerHTML,/Erneut versuchen/);
});
test('Zustimmung abgelehnt oder RPC fehlgeschlagen hinterlässt kein neues Abo',async()=>{
  const d=device();await d.ui.open();
  d.c.Notification.requestPermission=async()=>'denied';
  await d.click('enable');
  assert.equal(d.sub,null);assert.deepEqual(d.calls,['read']);
  d.c.Notification.permission='granted';
  d.api.rpc=async()=>({error:true});
  await d.click('enable');
  assert.equal(d.sub,null);
  assert.equal(await d.c.GudePush.binding(scope),undefined);
});

test('Kochbuch blendet im Wochenplan ausschließlich eigene fällige Kochhinweise ein',async()=>{
  const c=base(),banner={};
  const page=src('kochbuch/index.html');
  const code=page.slice(page.indexOf('let kitchenRead='),page.indexOf('function renderPlan()'));
  let user='a';
  const data={owner:'a',rules:[
    {app:'kochbuch',code:'rice',enabled:true,due:true},
    {app:'kochbuch',code:'prep',enabled:false,due:true},
    {app:'kochbuch',code:'chickpeas',enabled:true,due:false},
    {app:'wwm',code:'wwm',enabled:true,due:true}
  ]};
  c.document={addEventListener(){},getElementById:id=>id==='view-plan'?{classList:{contains:()=>true}}:banner};
  c.Cloud={enabled:true,getSession:async()=>({user:{id:user}}),client:{rpc:async()=>({data})}};
  vm.runInContext(code,c);
  await c.refreshKitchenReminders();
  assert.equal(banner.hidden,false);
  assert.equal(banner.textContent,c.GudePush.rules.rice[3]);
  user='b';await c.refreshKitchenReminders();assert.equal(banner.hidden,true);
  c.resetKitchenReminders();assert.equal(banner.textContent,'');
});
