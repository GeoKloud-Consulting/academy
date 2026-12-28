const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
const html=fs.readFileSync('portal/index.html','utf8');
assert.ok(html.indexOf('/portal/push.js')<html.indexOf('/portal/app.js'));
assert.match(html,/id="chat-push-toggle"/);
assert.match(fs.readFileSync('portal/app.js','utf8'),/await window.GK_DISABLE_PUSH_ON_SIGNOUT\?\.\(\);/);
const key='B'+'A'.repeat(86);
const auth='A'.repeat(22);
const endpoint='https://fcm.googleapis.com/fcm/send/test-subscription';
const id='12345678-1234-1234-1234-123456789012';
async function browserChecks(){
  const events=new Map(),listeners=new Map(),calls=[];
  let owned=false,sub=null,requests=0,unsubs=0,config=[{public_key:key}];
  const btn={addEventListener:(name,fn)=>listeners.set(name,fn),setAttribute(){}};
  const status={};
  const createSub=()=>({endpoint,toJSON:()=>({keys:{p256dh:key,auth}}),unsubscribe:async()=>{unsubs++;sub=null;return true;}});
  const reg={pushManager:{getSubscription:async()=>sub,subscribe:async opts=>{
    assert.equal(opts.userVisibleOnly,true);assert.equal(opts.applicationServerKey.length,65);
    return sub=createSub();
  }},getNotifications:async()=>[]};
  const window={isSecureContext:true,PushManager:class{},Notification:class{},
    addEventListener:(n,f)=>events.set(n,f),GK_PORTAL_DB:{rpc:async(name,args)=>{
      calls.push([name,args]);
      if(name==='get_chat_push_configuration')return {data:config};
      if(name==='get_chat_push_device')return {data:owned};
      if(name==='register_chat_push_device'){assert.equal(args.p_endpoint,endpoint);assert.equal(args.p_public_key,key);owned=true;return {data:true};}
      if(name==='disable_chat_push_device'){owned=false;return {data:true};}
      throw Error(name);
    }}};
  const Notification={permission:'default',requestPermission:async()=>{requests++;return Notification.permission='granted';}};
  window.Notification=Notification;
  const navigator={serviceWorker:{ready:Promise.resolve(reg),getRegistration:async()=>reg}};
  vm.runInNewContext(fs.readFileSync('portal/push.js','utf8'),{
    window,document:{getElementById:id=>id==='chat-push-toggle'?btn:status},navigator,Notification,atob,
    Uint8Array,setTimeout,clearTimeout,Promise
  });
  const ready=async(user='a')=>{events.get('gk:portal-ready')({detail:{user:{id:user}}});await new Promise(r=>setImmediate(r));};
  await ready(); assert.equal(requests,0);assert.equal(btn.disabled,false);
  await listeners.get('click')();assert.equal(requests,1);assert.equal(owned,true);assert.equal(btn.textContent,'Disable device alerts');
  await listeners.get('click')();assert.equal(owned,false);assert.equal(sub,null);assert.equal(unsubs,1);
  sub=createSub();await ready('b');assert.equal(owned,false);await listeners.get('click')();
  assert.equal(unsubs,2,'old browser subscription must be revoked before enrollment');
  await window.GK_DISABLE_PUSH_ON_SIGNOUT();assert.equal(owned,false);assert.equal(sub,null);
  config=[];await ready();assert.equal(btn.disabled,true);assert.equal(requests,2);
}
async function serviceWorkerChecks(){
  const handlers=new Map(),shown=[],opened=[];let closed=0,focused=0,tabs=[];
  const self={location:{origin:'https://academy.example'},addEventListener:(k,v)=>handlers.set(k,v),
    registration:{showNotification:async(title,opts)=>shown.push({title,...opts})},
    clients:{matchAll:async()=>tabs,openWindow:async url=>opened.push(url)}};
  vm.runInNewContext(fs.readFileSync('portal/sw.js','utf8'),{self,URL});
  async function fire(name,data){let promise;handlers.get(name)({...data,waitUntil:p=>promise=p});await promise;}
  await fire('push',{data:{json:()=>({job:id.replace(/-/g,''),kind:'group',body:'SECRET',url:'https://evil.example'})}});
  assert.match(shown[0].body,/group chat/);assert.ok(!JSON.stringify(shown).includes('SECRET'));
  assert.ok(!JSON.stringify(shown).includes('evil.example'));
  const notification={tag:shown[0].tag,close:()=>closed++};
  await fire('notificationclick',{notification});assert.deepEqual(opened,['/portal/']);assert.equal(closed,1);
  tabs=[{url:'https://evil.example/portal/',focus:async()=>{throw Error('wrong origin');}},
    {url:'https://academy.example/portal/',focus:async()=>focused++}];
  await fire('notificationclick',{notification});assert.equal(focused,1);assert.equal(opened.length,1);
}
async function workerChecks(){
  const token='a'.repeat(64),secret='service-secret';
  let handler,deliver=true,sends=0,providerStatus=201,dest=endpoint,finish=[],payload;
  const Deno={serve:fn=>handler=fn,env:{get:n=>({
    CHAT_PUSH_WORKER_SECRET:token,SUPABASE_URL:'https://project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY:secret,CHAT_PUSH_VAPID_PUBLIC_KEY:key,
    CHAT_PUSH_VAPID_PRIVATE_KEY:'A'.repeat(43),CHAT_PUSH_VAPID_SUBJECT:'mailto:admin@example.com'
  })[n]}};
  const webpush={setVapidDetails(){},generateRequestDetails:(subscription,body,opts)=>{
    assert.equal(subscription.endpoint,dest);
    assert.equal(opts.contentEncoding,'aes128gcm');
    assert.equal(opts.topic,id.replace(/-/g,''));
    payload=JSON.parse(body);
    return {headers:{Authorization:'vapid proof'},body:new Uint8Array([1,2])};
  }};
  const fetch=async(url,opts)=>{
    assert.equal(opts.redirect,'error');
    if(url.startsWith('https://project.supabase.co/')){
      assert.equal(opts.headers.Authorization,'Bearer '+secret);
      if(url.endsWith('claim_chat_push_jobs'))return Response.json([{job_id:id,token:id}]);
      if(url.endsWith('get_chat_push_delivery'))return Response.json(deliver?[{job_id:id,endpoint:dest,p256dh:key,auth_secret:auth,vapid_public_key:key,notification_kind:'direct'}]:[]);
      if(url.endsWith('finish_chat_push_job')){finish.push(JSON.parse(opts.body));return Response.json(true);}
      throw Error('unknown RPC');
    }
    sends++;assert.equal(url,dest);assert.equal(opts.headers.Authorization,'vapid proof');
    assert.ok(!JSON.stringify(opts.headers).includes(secret));
    return new Response(null,{status:providerStatus});
  };
  const src=stripTypeScriptTypes(fs.readFileSync('supabase/functions/send-chat-push-notifications/index.ts','utf8').replace(/^import webpush.*$/m,''));
  vm.runInNewContext(src,{Deno,webpush,fetch,URL,Response,AbortSignal,Uint8Array});
  const call=async(t=token)=>handler(new Request('https://edge.example',{method:'POST',headers:{'x-chat-push-key':t}}));
  assert.equal((await call('wrong')).status,401);assert.equal(sends,0);
  assert.equal((await call()).status,200);assert.equal(sends,1);assert.deepEqual(payload,{kind:'direct',job:id.replace(/-/g,'')});
  assert.equal(finish.at(-1).p_outcome,'sent');
  providerStatus=410;await call();assert.equal(finish.at(-1).p_outcome,'expired_subscription');
  providerStatus=429;await call();assert.equal(finish.at(-1).p_outcome,'retry');
  for(const invalid of ['https://evil.example/','https://fcm.googleapis.com.evil.example/fcm/send/test','https://fcm.googleapis.com:443/fcm/send/test','https://fcm.googleapis.com@evil.example/fcm/send/test']){
    dest=invalid;await call();assert.equal(finish.at(-1).p_error_code,'unsupported_endpoint');
  }
  assert.equal(sends,3);
  deliver=false;await call();assert.equal(finish.at(-1).p_outcome,'cancelled');assert.equal(sends,3);
}
(async()=>{await browserChecks();await serviceWorkerChecks();await workerChecks();
console.log('Push checks passed: user gesture, per-device opt-out, shared-device sign-out, private alerts, fixed portal destination, worker authentication, redirect/endpoint controls, retries and access cancellation.');
})().catch(e=>{console.error(e);process.exitCode=1;});
