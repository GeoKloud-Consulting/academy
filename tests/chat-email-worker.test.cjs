const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
const secret='a'.repeat(64);
const env={
 CHAT_EMAIL_WORKER_SECRET:secret,SUPABASE_URL:'https://example.supabase.test',
 SUPABASE_SERVICE_ROLE_KEY:'fixture-service-key',RESEND_API_KEY:'fixture-provider-key',
 CHAT_EMAIL_FROM:'GeoKloud Academy <notifications@example.test>',
};
const calls=[],finished=[],emails=[];
const claims=[
 {job_id:'direct-1',token:'token-1'},
 {job_id:'group-1',token:'token-2'},
 {job_id:'opted-out',token:'token-3'},
 {job_id:'retry-1',token:'token-4'},
];
let handler;
const context=vm.createContext({
 Deno:{env:{get:key=>env[key]},serve:fn=>{handler=fn;}},
 Request,Response,Headers,URL,AbortSignal,
 setTimeout:fn=>{fn();return 1;},
 fetch:async(url,options)=>{
  calls.push({url:String(url),options});
  const data=JSON.parse(options.body);
  if(String(url).endsWith('/claim_chat_email_jobs'))return Response.json(claims);
  if(String(url).endsWith('/get_chat_email_delivery')){
   const c=claims.find(x=>x.job_id===data.p_job_id&&x.token===data.p_token);
   if(!c||c.job_id==='opted-out')return Response.json([]);
   return Response.json([{
    job_id:c.job_id,recipient_email:'recipient@example.test',recipient_name:'Sample <User>',
    sender_name:'Sender <Name>',conversation_name:'Mentor Group · Cohort 3',
    notification_kind:c.job_id==='group-1'?'group':'direct',message_count:c.job_id==='group-1'?4:1,
    body:'This private body must never appear',
   }]);
  }
  if(String(url).endsWith('/finish_chat_email_job')){finished.push(data);return Response.json(true);}
  if(String(url)==='https://api.resend.com/emails'){
   emails.push({data,headers:options.headers});
   if(options.headers['Idempotency-Key'].endsWith('retry-1'))return Response.json({}, {status:429});
   return Response.json({id:'fixture'});
  }
  throw Error(String(url));
 }
});
vm.runInContext(stripTypeScriptTypes(fs.readFileSync('supabase/functions/send-chat-email-notifications/index.ts','utf8')),context);
const request=(key=secret)=>new Request('https://example.test/worker',{method:'POST',headers:{'x-chat-notification-key':key}});
(async()=>{
 assert.equal((await handler(request('wrong'))).status,401);
 assert.equal(calls.length,0);
 const key=env.RESEND_API_KEY;delete env.RESEND_API_KEY;
 assert.equal((await handler(request())).status,503);
 assert.equal(calls.length,0);
 env.RESEND_API_KEY=key;
 const result=await handler(request());
 assert.equal(result.status,200);
 assert.deepEqual(await result.json(),{claimed:4,sent:2,retried:1,cancelled:1,failed:0});
 assert.equal(emails.length,3,'Revoked jobs cannot reach the provider');
 assert.equal(emails[0].data.subject,'You have a new message from Sender <Name>');
 assert.match(emails[0].data.html,/Sender &lt;Name&gt;/);
 assert.match(emails[0].data.text,/academy\.geokloudconsulting\.com\/portal\//);
 assert.equal(emails[1].data.subject,'You have 4 new group messages');
 assert.match(emails[1].data.text,/Mentor Group/);
 for(const email of emails){
   assert.equal(email.data.to.length,1);
   assert.ok(!JSON.stringify(email.data).includes('This private body'));
   assert.match(email.headers['Idempotency-Key'],/^geokloud-chat\//);
 }
 assert.deepEqual(finished.map(x=>x.p_outcome),['sent','sent','cancelled','retry']);
 assert.equal(finished[3].p_error_code,'provider_429');
 console.log('Email worker checks passed: authentication, revalidation, summaries, private content, and retry handling.');
})().catch(e=>{console.error(e);process.exitCode=1});
