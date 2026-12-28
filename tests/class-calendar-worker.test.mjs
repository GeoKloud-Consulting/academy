import assert from 'node:assert/strict';
import {handleClassCalendar,buildCalendarMail} from '../supabase/functions/send-class-calendar-invitations/handler.mjs';

const uuid=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const secret='a'.repeat(64),sender='GeoKloud Academy <academy@example.com>';
const envs={CHAT_EMAIL_WORKER_SECRET:secret,SUPABASE_SERVICE_ROLE_KEY:'test-service',SUPABASE_URL:'https://test.supabase.co',RESEND_API_KEY:'fake-key',CHAT_EMAIL_FROM:sender};
const env=k=>envs[k],pause=async()=>{},calls=[];
const request=(key=secret,method='POST')=>new Request('https://local/worker',{method,headers:{'x-chat-notification-key':key}});
const job={job_id:uuid(1),session_id:uuid(10),sequence:0,action:'request',title:'GIS, raster; \\ 🗺️ '+ 'é'.repeat(90)+'\r\nATTENDEE:evil@example.com <img src=x>',
  starts_at:'2027-01-08T09:00:00Z',ends_at:'2027-01-08T11:00:00Z',stamp:'2026-12-28T16:00:00Z',recipient_email:'mentee@example.com'};
const attachment=mail=>Buffer.from(mail.attachments[0].content,'base64').toString('utf8');
const unfold=s=>s.replace(/\r\n[ \t]/g,'');
const mail=buildCalendarMail(job,sender),ics=attachment(mail),unfolded=unfold(ics);
assert.deepEqual(mail.to,['mentee@example.com']);
assert.equal(mail.attachments[0].filename,'geokloud-class.ics');
assert.match(unfolded,/METHOD:REQUEST\r\n/);
assert.match(unfolded,/UID:10000000-0000-4000-8000-000000000010@academy\.geokloudconsulting\.com/);
assert.match(unfolded,/SEQUENCE:0\r\n/);
assert.match(unfolded,/DTSTART:20270108T090000Z/);
assert.match(unfolded,/DTEND:20270108T110000Z/);
assert.match(unfolded,/DTSTAMP:20261228T160000Z/);
assert.match(unfolded,/SUMMARY:GIS\\, raster\\; \\\\/);
assert.equal(unfolded.match(/^ATTENDEE[;:]/gm).length,1);
assert.match(unfolded,/mailto:mentee@example\.com/);
assert.match(unfolded,/ORGANIZER;CN="GeoKloud Academy":mailto:academy@example\.com/);
assert.ok(ics.split('\r\n').every(line=>Buffer.byteLength(line)<=75),'folded UTF-8 lines must fit 75 octets');
assert.match(mail.text,/10:00/);assert.match(mail.text,/12:00/);assert.match(mail.text,/WAT/);
assert.ok(!mail.subject.includes('\r')&&!mail.subject.includes('\n'));
assert.match(mail.html,/&lt;img src=x&gt;/);assert.doesNotMatch(mail.html,/<img src=x>/);
assert.match(mail.text,/https:\/\/academy\.geokloudconsulting\.com\/portal\//);
assert.deepEqual(buildCalendarMail(job,sender),mail,'same version must produce identical payload');

const updated=buildCalendarMail({...job,sequence:2,starts_at:'2027-01-09T09:00:00Z',ends_at:'2027-01-09T11:00:00Z'},sender);
assert.match(updated.subject,/Class update/);assert.match(unfold(attachment(updated)),/SEQUENCE:2\r\n/);
assert.match(unfold(attachment(updated)),/DTSTART:20270109T090000Z/);
const cancelled=buildCalendarMail({...job,sequence:3,action:'cancel',title:'Confidential changed title'},sender);
assert.match(unfold(attachment(cancelled)),/METHOD:CANCEL/);assert.match(unfold(attachment(cancelled)),/STATUS:CANCELLED/);
assert.match(unfold(attachment(cancelled)),/SEQUENCE:3\r\n/);
assert.match(unfold(attachment(cancelled)),/UID:10000000-0000-4000-8000-000000000010@academy\.geokloudconsulting\.com/);
assert.doesNotMatch(JSON.stringify(cancelled)+attachment(cancelled),/Confidential changed title/);
for(const bad of [{recipient_email:'someone@example.com,other@example.com'},{session_id:'evil\r\nATTENDEE:other@example.com'},{starts_at:null},{ends_at:job.starts_at},{sequence:-1},{action:'unknown'}]){
  assert.throws(()=>buildCalendarMail({...job,...bad},sender),/invalid_delivery/);
}

let claims=[{job_id:uuid(1),token:uuid(101)},{job_id:uuid(2),token:uuid(102)}],deliver=true,providerStatus=200;
const fetcher=async(url,options)=>{
  calls.push([url,options]);
  if(url.endsWith('/claim_portal_class_calendar'))return Response.json(claims);
  if(url.endsWith('/get_portal_class_calendar_delivery')){
    const b=JSON.parse(options.body);
    return Response.json(deliver&&b.p_job_id===job.job_id?[job]:[]);
  }
  if(url.endsWith('/finish_portal_class_calendar'))return Response.json(true);
  if(url==='https://api.resend.com/emails')return new Response('{}',{status:providerStatus});
  throw Error('Unexpected URL');
};
assert.equal((await handleClassCalendar(request('wrong'),env,fetcher,pause)).status,401);
assert.equal((await handleClassCalendar(request(secret,'GET'),env,fetcher,pause)).status,405);
assert.equal(calls.length,0);
let r=await handleClassCalendar(request(),env,fetcher,pause);assert.equal(r.status,200);
assert.deepEqual(await r.json(),{claimed:2,sent:1,retried:0,skipped:1,failed:0});
const provider=calls.find(([url])=>url==='https://api.resend.com/emails')[1],body=JSON.parse(provider.body);
assert.equal(provider.headers['Idempotency-Key'],'geokloud-calendar/'+job.job_id+'/0');
assert.equal(provider.redirect,'error');
assert.deepEqual(body,mail);
assert.doesNotMatch(JSON.stringify(body),/fake-key|test-service|private-rollback|meeting_password/);
calls.length=0;deliver=false;
r=await handleClassCalendar(request(),env,fetcher,pause);assert.equal((await r.json()).skipped,2);assert.ok(!calls.some(([u])=>u==='https://api.resend.com/emails'));
calls.length=0;deliver=true;providerStatus=429;
r=await handleClassCalendar(request(),env,fetcher,pause);assert.equal((await r.json()).retried,1);
assert.ok(calls.some(([u,o])=>u.endsWith('/finish_portal_class_calendar')&&JSON.parse(o.body).p_outcome==='retry'));
assert.equal(calls.find(([url])=>url==='https://api.resend.com/emails')[1].headers['Idempotency-Key'],'geokloud-calendar/'+job.job_id+'/0');
calls.length=0;providerStatus=400;
r=await handleClassCalendar(request(),env,fetcher,pause);assert.equal((await r.json()).failed,1);
assert.ok(calls.some(([u,o])=>u.endsWith('/finish_portal_class_calendar')&&JSON.parse(o.body).p_outcome==='failed'));
console.log('Class calendar tests passed: private delivery, UTC/WAT, iCalendar escaping and UTF-8 folding, stable UID/sequence, updates/cancellation, authentication, stale-job skip, retry and idempotency.');
