/* GUDE Apps – Kontoauswahl und getrennte Push-Freigabe je Browser. */
'use strict';
window.createGudeNotifications = function({client,user,openSheet,toast}){
  const $=s=>document.querySelector(s);
  const {rules,apps,supported,binding}=GudePush;
  const bell=$('#dueBell');
  const scope=new URL('./',location.href).href;
  const supportedHere=()=>!!(window.isSecureContext && navigator.serviceWorker && window.PushManager && window.Notification && window.caches);
  const groups=[
    ['Kochbuch','#365a80',['rice','chickpeas','prep','menu']],
    ['Vokabeln','#138097',['english','croatian']],
    ['WWM','#66459d',['wwm']],
    ['Fitness','#297555',['training']],
    ['Listen','#b96c10',['shopping']]
  ];
  let state=null, active=false, busy=false, version=0;
  const isOpen=()=>!$('#backdrop').hidden && !!$('#reminders');
  const valid=(u,n)=>u && user()===u && version===n;
  const due=()=>state?.rules.filter(r=>r.enabled && r.due) || [];
  function badge(){
    const count=due().length;
    bell.hidden=!count;
    bell.querySelector('.badge').textContent=String(count);
    bell.setAttribute('aria-label',count===1?'Eine Erinnerung':count+' Erinnerungen');
  }
  async function rpc(cmd,args,u,n){
    if(!valid(u,n))throw Error('session');
    const {data,error}=await client().rpc('gude_notifications',{cmd,args});
    if(error || !data || data.owner!==u || !valid(u,n))throw Error('request');
    data.rules=data.rules.filter(r=>supported(r.code) && rules[r.code][0]===r.app &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time));
    return data;
  }
  async function registration(){
    const reg=await navigator.serviceWorker.getRegistration(scope);
    if(!reg?.active || reg.scope!==scope || !reg.pushManager)throw Error('worker');
    return reg;
  }
  async function deviceReady(data){
    if(!data.device || !supportedHere() || Notification.permission!=='granted')return false;
    try {
      const reg=await registration();
      return await binding(scope)===data.device && !!(await reg.pushManager.getSubscription());
    } catch {return false;}
  }
  async function forget(){
    if(!navigator.serviceWorker)return;
    try {await binding(scope,null);} catch {}
    try {
      const reg=await registration();
      const sub=await reg.pushManager.getSubscription();
      if(sub)await sub.unsubscribe();
      for(const note of await reg.getNotifications())if(note.tag.startsWith('gude-'))note.close();
    } catch {}
  }
  async function enable(u,n){
    if(!state?.pub || !supportedHere())throw Error('worker');
    // Die Anfrage muss unmittelbar aus dem Klick folgen.
    if(Notification.permission!=='granted' && await Notification.requestPermission()!=='granted')throw Error('denied');
    const reg=await registration();
    const key=state.pub.replace(/-/g,'+').replace(/_/g,'/');
    const applicationServerKey=Uint8Array.from(atob(key),ch=>ch.charCodeAt(0));
    const previous=await reg.pushManager.getSubscription();
    if(!valid(u,n))throw Error('session');
    if(previous)await previous.unsubscribe();
    await binding(scope,null);
    if(!valid(u,n))throw Error('session');
    const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
    let data;
    try {
      data=await rpc('subscribe',sub.toJSON(),u,n);
      if(!data.device)throw Error('subscription');
      await binding(scope,data.device);
      if(!valid(u,n))throw Error('session');
      return data;
    } catch(e) {
      await sub.unsubscribe().catch(()=>{});
      if(data?.device && valid(u,n))await rpc('unsubscribe',{},u,n).catch(()=>{});
      throw e;
    }
  }
  function pushBox(){
    const available=supportedHere();
    const denied=available && Notification.permission==='denied';
    const reason=!state.pub?'Der Push-Dienst ist noch nicht verfügbar.':
      !available?'Push ist in diesem Browser nicht verfügbar.':
      denied?'Benachrichtigungen sind blockiert. Erlaube sie in den Website-Einstellungen.':
      active?'Auf diesem Gerät aktiv. Du erhältst die unten gewählten Hinweise auch bei geschlossener App.':
      'Nur auf Wunsch. Dein Browser-Pushdienst übermittelt die Hinweise. Sie können auf dem Sperrbildschirm stehen.';
    return `<section class="rem-box"><h3>Push auf diesem Gerät · ${active?'An':'Aus'}</h3>
      <p>${reason}</p><div class="actions">
      ${active?'<button class="btn primary" data-rem="test">Test senden</button>':
        state.pub && available && !denied?'<button class="btn primary" data-rem="enable">Push aktivieren</button>':''}
      ${state.device?'<button class="btn" data-rem="disable">Push ausschalten</button>':''}
      </div></section>`;
  }
  function row(r){
    const [,title,hint]=rules[r.code];
    return `<div class="rem-rule"><label>
      <span><b>${title}</b><small>${hint}</small>${r.enabled?'':`<small>Um ${r.time} Uhr</small>`}</span>
      <input type="checkbox" role="switch" aria-label="${title}" data-rule="${r.code}" ${r.enabled?'checked':''}>
      </label>${r.enabled?`<label class="rem-time">Uhrzeit<input type="time" required value="${r.time}" aria-label="Uhrzeit für ${title}" data-rule="${r.code}"></label>`:''}</div>`;
  }
  function draw(){
    if(!isOpen())return;
    const pane=$('#reminders'), y=$('#sheet').scrollTop;
    const list=state.rules, current=due();
    const sections=groups.map(([label,color,codes])=>{
      const items=codes.map(c=>list.find(r=>r.code===c)).filter(Boolean);
      return items.length?`<section><h3 class="rem-group" style="--appcolor:${color}">${label}</h3>${items.map(row).join('')}</section>`:'';
    }).join('');
    pane.innerHTML=(current.length?`<section class="rem-box"><h3>Heute noch offen</h3>${current.map(r=>
      `<a href="${apps[r.app][1]}">${rules[r.code][3]}</a>`).join('')}</section>`:'')+pushBox()+
      `<p>Deine Auswahl gilt für dein Konto. In der Übersicht erscheint eine Glocke, sobald etwas ansteht. Alle Zeiten gelten für Berlin.</p>`+
      (sections||'<p>Für deine freigegebenen Apps sind noch keine Erinnerungen verfügbar.</p>')+
      (list.some(r=>r.enabled)?'<button class="btn wide" data-rem="pause">Alle Erinnerungen ausschalten</button>':'');
    $('#sheet').scrollTop=y;
    pane.onchange=change;
  }
  function update(data,enabled){
    state=data;
    active=enabled;
    badge();
  }

  async function refresh(show=false){
    if(busy || !user())return;
    const n=++version, u=user();
    try {
      const data=await rpc('read',{},u,n);
      const enabled=await deviceReady(data);
      if(!valid(u,n))return;
      const changed=active!==enabled || JSON.stringify(data)!==JSON.stringify(state);
      update(data,enabled);
      if(show || (changed && document.activeElement?.type!=='time'))draw();
    } catch {
      if(!valid(u,n))return;
      if(show && isOpen())$('#reminders').innerHTML='<p>Erinnerungen konnten nicht geladen werden. Prüfe deine Verbindung.</p><button class="btn wide" data-rem="reload">Erneut versuchen</button>';
    }
  }
  async function save(cmd,args={}){
    const u=user();
    if(busy || !state || state.owner!==u)return;
    busy=true;
    const n=++version;
    $('#reminders').querySelectorAll('input,button').forEach(el=>el.disabled=true);
    try {
      const data=cmd==='enable'?await enable(u,n):await rpc(cmd,args,u,n);
      if(cmd==='unsubscribe')await forget();
      const enabled=await deviceReady(data);
      if(!valid(u,n))return;
      update(data,enabled);
      if(cmd==='test')toast('Test angefordert. Schau in deine Benachrichtigungen.');
      if(cmd==='enable')toast(enabled?'Push ist auf diesem Gerät aktiv.':'Bitte lade die App erneut.');
    } catch(e) {
      if(!valid(u,n))return;
      if(cmd==='enable')active=false;
      toast(e.message==='denied'?'Keine Freigabe. Push bleibt aus.':
        cmd==='test'?'Test nicht möglich. Bitte warte 30 Sekunden.':
        cmd==='enable'?'Aktivierung fehlgeschlagen. Bitte die App online neu laden.':
        'Speichern fehlgeschlagen. Bitte erneut versuchen.');
    } finally {
      if(valid(u,n)){
        busy=false;
        draw();
      }
    }
  }
  function change(e){
    const el=e.target, code=el.dataset.rule;
    const rule=state?.rules.find(r=>r.code===code);
    if(!rule || busy)return;
    const enabled=el.type==='checkbox'?el.checked:rule.enabled;
    const time=el.type==='time'?el.value:rule.time;
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)){draw();return;}
    return save('rule',{code,enabled,time});
  }
  function click(e){
    const action=e.target.closest('[data-rem]')?.dataset.rem;
    if(action==='reload')return refresh(true);
    if(['enable','test','pause'].includes(action))return save(action);
    if(action==='disable')return save('unsubscribe');
  }
  function open(){
    if(!user())return;
    if(state && state.owner!==user())reset();
    openSheet('Benachrichtigungen','<div id="reminders" class="rem-ui"><p role="status">Wird geladen …</p></div>',click);
    return refresh(true);
  }
  function reset(){
    version++;
    busy=false;
    update(null,false);
  }
  function start(){
    if(state && state.owner!==user())reset();
    if(location.hash==='#erinnerungen'){
      history.replaceState(history.state,'',location.pathname+location.search);
      return open();
    }
    return refresh();
  }
  bell.onclick=open;
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  window.addEventListener('hashchange',()=>{if(location.hash==='#erinnerungen')start();});
  setInterval(()=>{if(!document.hidden && state?.rules.some(r=>r.enabled))refresh();},60000);
  return {start,open,reset,forget};
};
