// Server-only. A one-use ticket from Postgres selects the batch. The caller
// cannot supply an address, user or payload. No subscription data in logs.
import webpush from "npm:web-push@3.6.7";
type Device = { id:string; codes:string[]; subscription:{ endpoint:string; keys:{auth:string;p256dh:string} } };
type Keys = { publicKey:string; privateKey:string };
const site = "https://dariogude.github.io/gudeapps/";
const api = Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/";
const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
async function rpc(name:string, body:object) {
  const res = await fetch(api + name, {
    method:"POST", headers:{apikey:secret, authorization:"Bearer "+secret, "content-type":"application/json"},
    redirect:"error", signal:AbortSignal.timeout(5500), body: JSON.stringify(body)
  });
  if (!res.ok) throw Error("database");
  return res.json();
}
function request(device:Device, pair:Keys) {
  const url = new URL(device.subscription.endpoint);
  const paths:Record<string,RegExp> = {
    "fcm.googleapis.com": /^\/(wp|fcm)\//,
    "updates.push.services.mozilla.com": /^\/wpush\//,
    "web.push.apple.com": /^\//
  };
  if (url.protocol!=="https:" || url.port || url.username || url.password || url.search || url.hash ||
      !Object.hasOwn(paths,url.hostname) || !paths[url.hostname].test(url.pathname)) throw Error("origin");
  return webpush.generateRequestDetails(device.subscription,
    JSON.stringify({v:1,device:device.id,codes:device.codes,until:Date.now()+900000}), {
      TTL:900, urgency:"normal", contentEncoding:"aes128gcm",
      vapidDetails:{subject:site,publicKey:pair.publicKey,privateKey:pair.privateKey}
    });
}
async function deliver(device:Device,pair:Keys) {
  let req;
  try { req=request(device,pair); } catch { return {id:device.id,status:"failed"}; }
  try {
    const headers=new Headers(req.headers);
    headers.delete("Content-Length");
    const res=await fetch(device.subscription.endpoint,{method:"POST",headers,
      body:new Uint8Array(req.body),redirect:"error",signal:AbortSignal.timeout(8000)});
    await res.body?.cancel().catch(()=>{});
    const status=res.ok?"sent":[404,410].includes(res.status)?"expired":
      res.status===429 || res.status>=500?"retry":"failed";
    return {id:device.id,status};
  } catch { return {id:device.id,status:"retry"}; }
}
Deno.serve(async req=>{
  const ticket=req.headers.get("x-gude-ticket")||"";
  if(req.method!=="POST" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(ticket))
    return new Response(null,{status:403});
  try {
    const data=await rpc("gude_push_claim",{p_ticket:ticket});
    if(!data) return new Response(null,{status:403});
    let result;
    if(data.init){
      const pair=webpush.generateVAPIDKeys();
      // Offline self-test of request construction, no HTTP delivery.
      const probe=request({id:"selftest",codes:["test"],subscription:{
        endpoint:"https://fcm.googleapis.com/fcm/send/localtest",
        keys:{p256dh:webpush.generateVAPIDKeys().publicKey,auth:"AAAAAAAAAAAAAAAAAAAAAA"}
      }},pair);
      if(!probe.body?.length) throw Error("selftest");
      result=pair;
    } else {
      result=await Promise.all(data.outbox.map((d:Device)=>deliver(d,data.vapid)));
    }
    const ok=await rpc("gude_push_finish",{p_ticket:ticket,p_result:result});
    return new Response(null,{status:ok?204:409});
  } catch { return new Response(null,{status:500}); }
});
