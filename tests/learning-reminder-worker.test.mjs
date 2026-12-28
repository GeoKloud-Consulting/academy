import assert from 'node:assert/strict';
import {handleLearningReminders} from '../supabase/functions/send-learning-reminders/handler.mjs';
const secret='a'.repeat(64),envs={CHAT_EMAIL_WORKER_SECRET:secret,SUPABASE_SERVICE_ROLE_KEY:'test-service',SUPABASE_URL:'https://test.supabase.co',RESEND_API_KEY:'fake-key',CHAT_EMAIL_FROM:'test@example.com'};
const env=k=>envs[k],pause=async()=>{},calls=[];
const request=(key=secret,method='POST')=>new Request('https://local/worker',{method,headers:{'x-chat-notification-key':key}});
let claims=[{job_id:'id1',token:'token1'},{job_id:'id2',token:'token2'}],deliver=true,providerStatus=200;
const fetcher=async(url,options)=>{
  calls.push([url,options]);
  if(url.endsWith('/claim_portal_learning_reminders'))return Response.json(claims);
  if(url.endsWith('/get_portal_learning_reminder_delivery')){
    const b=JSON.parse(options.body);
    return Response.json(deliver&&b.p_job_id==='id1'?[{job_id:'id1',recipient_email:'recipient@example.com'}]:[]);
  }
  if(url.endsWith('/finish_portal_learning_reminder'))return Response.json(true);
  if(url==='https://api.resend.com/emails')return new Response('{}',{status:providerStatus});
  throw Error('Unexpected URL');
};
assert.equal((await handleLearningReminders(request('wrong'),env,fetcher,pause)).status,401);
assert.equal(calls.length,0);
assert.equal((await handleLearningReminders(request(secret,'GET'),env,fetcher,pause)).status,405);
assert.equal(calls.length,0);
let r=await handleLearningReminders(request(),env,fetcher,pause);assert.equal(r.status,200);
let result=await r.json();assert.deepEqual(result,{claimed:2,sent:1,retried:0,cancelled:1,failed:0});
const provider=calls.find(([url])=>url==='https://api.resend.com/emails')[1],body=JSON.parse(provider.body);
assert.equal(provider.headers['Idempotency-Key'],'geokloud-learning/id1');
assert.deepEqual(body.to,['recipient@example.com']);assert.match(body.text,/https:\/\/academy\.geokloudconsulting\.com\/portal\//);
assert.doesNotMatch(JSON.stringify(body),/fake-key|token1|mentor_id|task_snapshot/);
calls.length=0;deliver=false;
r=await handleLearningReminders(request(),env,fetcher,pause);result=await r.json();assert.equal(result.cancelled,2);assert.ok(!calls.some(([u])=>u==='https://api.resend.com/emails'));
calls.length=0;deliver=true;providerStatus=429;
r=await handleLearningReminders(request(),env,fetcher,pause);result=await r.json();assert.equal(result.retried,1);
assert.ok(calls.some(([u,o])=>u.endsWith('/finish_portal_learning_reminder')&&JSON.parse(o.body).p_outcome==='retry'));
console.log('Learning reminders worker passed: authenticated dispatch, one recipient, private content, opt-out cancellation, retry and idempotency.');
