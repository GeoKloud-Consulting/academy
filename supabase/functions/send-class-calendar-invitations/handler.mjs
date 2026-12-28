// Private event mail. Calendar attachment uses the documented Resend
// filename/base64 API, with a stable UID, sequence and stamp for each version.
const PORTAL = "https://academy.geokloudconsulting.com/portal/";
const encoder = new TextEncoder();
const response = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: {"Content-Type":"application/json","Cache-Control":"no-store"},
});
function tokenMatches(expected, supplied) {
  if (!/^[a-f0-9]{64}$/i.test(expected) || expected.length!==supplied.length) return false;
  let diff=0;
  for(let i=0;i<expected.length;i++) diff|=expected.charCodeAt(i)^supplied.charCodeAt(i);
  return diff===0;
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const validEmail = s=>typeof s==="string" && s.length<=254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(s);
const organizerEmail = from => {
  const m=from.match(/<([^<>]+)>$/);
  const email=(m?m[1]:from).trim();
  return validEmail(email)?email:null;
};
const mailto=email=>{
  const i=email.lastIndexOf("@");
  return "mailto:"+encodeURIComponent(email.slice(0,i))+"@"+email.slice(i+1);
};
const safeTitle = s=>[...String(s??"").replace(/[\u0000-\u001f\u007f]/g," ").trim()].slice(0,240).join("") || "GeoKloud Academy class";
function icsText(s) {
  return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,"")
    .replace(/\\/g,"\\\\").replace(/\r\n|\r|\n/g,"\\n").replace(/;/g,"\\;").replace(/,/g,"\\,");
}
// RFC 5545 content lines are folded at 75 UTF-8 octets, not characters.
function fold(line) {
  let out="", current="", size=0;
  for(const ch of line) {
    const n=encoder.encode(ch).length;
    if(size+n>75){out+=current+"\r\n";current=" ";size=1;}
    current+=ch;size+=n;
  }
  return out+current;
}
const icsDate=d=>d.toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
const htmlText=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const bytesBase64=s=>btoa(String.fromCharCode(...encoder.encode(s)));
const wat=(date,showDate)=>new Intl.DateTimeFormat("en-GB",{
  timeZone:"Africa/Lagos",...(showDate?{dateStyle:"full"}:{}),timeStyle:"short",hourCycle:"h23",
}).format(date);

export function buildCalendarMail(job,from) {
  const organizer=organizerEmail(from), start=new Date(job.starts_at), end=new Date(job.ends_at), stamp=new Date(job.stamp);
  if(!organizer||!validEmail(job.recipient_email)||!uuid.test(job.session_id)||!uuid.test(job.job_id)||
    !Number.isSafeInteger(job.sequence)||job.sequence<0||!["request","cancel"].includes(job.action)||
    typeof job.starts_at!=="string"||typeof job.ends_at!=="string"||typeof job.stamp!=="string"||
    !Number.isFinite(+start)||!Number.isFinite(+end)||!Number.isFinite(+stamp)||end<=start) throw Error("invalid_delivery");
  const cancelled=job.action==="cancel",method=cancelled?"CANCEL":"REQUEST",
    title=cancelled?"GeoKloud Academy class":safeTitle(job.title),
    headline=cancelled?"Class cancellation":job.sequence>0?"Class update":"New live class",
    details=cancelled?"The calendar booking for this class is no longer valid. Remove the original event if your calendar does not apply the cancellation automatically.":
      "Open the attached calendar file to add or update this class. Sign in to Academy for meeting access. If your calendar imports a separate copy, remove the old entry.";
  const description=cancelled?"This class booking has been cancelled.":("Join through your authenticated Academy portal: "+PORTAL);
  const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//GeoKloud Academy//Class Calendar//EN","CALSCALE:GREGORIAN","METHOD:"+method,
    "BEGIN:VEVENT","UID:"+job.session_id+"@academy.geokloudconsulting.com","SEQUENCE:"+job.sequence,"DTSTAMP:"+icsDate(stamp),
    "DTSTART:"+icsDate(start),"DTEND:"+icsDate(end),"SUMMARY:"+icsText(title),"DESCRIPTION:"+icsText(description),
    "ORGANIZER;CN=\"GeoKloud Academy\":"+mailto(organizer),
    "ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:"+mailto(job.recipient_email),
    "CLASS:PRIVATE","STATUS:"+(cancelled?"CANCELLED":"CONFIRMED"),...(cancelled?[]:["URL:"+PORTAL]),
    "END:VEVENT","END:VCALENDAR"];
  const ics=lines.map(fold).join("\r\n")+"\r\n";
  const schedule=wat(start,true)+" – "+wat(end,true)+" (WAT)";
  const text=headline+"\n"+title+"\n"+schedule+"\n\n"+details+"\n\n"+PORTAL+
    "\n\nManage learning emails under Performance / My progress.";
  const html='<div style="max-width:560px;font:15px/1.6 Arial,sans-serif;color:#26374e">'+
    '<h2 style="color:#12345a">GeoKloud Academy · '+headline+'</h2><h3>'+htmlText(title)+'</h3><p>'+htmlText(schedule)+'</p>'+
    '<p>'+htmlText(details)+'</p><p><a href="'+PORTAL+'" style="background:#153b96;border-radius:6px;color:white;padding:10px 16px;text-decoration:none">Open Academy portal</a></p>'+
    '<p style="color:#64748b;font-size:12px">Manage learning emails under Performance / My progress.</p></div>';
  return {from,to:[job.recipient_email],subject:"GeoKloud Academy — "+headline+(cancelled?"":": "+title),text,html,
    attachments:[{filename:cancelled?"class-cancellation.ics":"geokloud-class.ics",content:bytesBase64(ics)}]};
}

export async function handleClassCalendar(request,env,fetcher=fetch,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))) {
  if(request.method!=="POST")return response({error:"Method not allowed"},405);
  if(!tokenMatches(env("CHAT_EMAIL_WORKER_SECRET")||"",request.headers.get("x-chat-notification-key")||""))
    return response({error:"Unauthorized"},401);
  const serviceKey=env("SUPABASE_SERVICE_ROLE_KEY")||"",supabaseUrl=(env("SUPABASE_URL")||"").replace(/\/$/,""),
    resendKey=env("RESEND_API_KEY")||"",from=env("CHAT_EMAIL_FROM")||"";
  if(!serviceKey||!supabaseUrl||!resendKey||!from||/[\r\n]/.test(from)||!organizerEmail(from))
    return response({error:"Delivery not configured"},503);
  async function rpc(name,args){
    const r=await fetcher(supabaseUrl+"/rest/v1/rpc/"+name,{method:"POST",redirect:"error",headers:{"Content-Type":"application/json",apikey:serviceKey,Authorization:"Bearer "+serviceKey},body:JSON.stringify(args),signal:AbortSignal.timeout(10000)});
    if(!r.ok)throw Error("database_rpc_error");return r.json();
  }
  const totals={claimed:0,sent:0,retried:0,skipped:0,failed:0},started=Date.now();
  const finish=async(c,outcome,code)=>{
    if(await rpc("finish_portal_class_calendar",{p_job_id:c.job_id,p_token:c.token,p_outcome:outcome,p_error_code:code})!==true) throw Error("lost_claim");
  };
  try{
    const claims=await rpc("claim_portal_class_calendar",{p_limit:15});
    if(!Array.isArray(claims))throw Error("bad_claims");totals.claimed=claims.length;
    for(const c of claims){
      if(!uuid.test(c?.job_id)||!uuid.test(c?.token)){totals.failed++;continue;}
      try{
        if(Date.now()-started>42000){await finish(c,"retry","worker_budget");totals.retried++;continue;}
        const rows=await rpc("get_portal_class_calendar_delivery",{p_job_id:c.job_id,p_token:c.token});
        if(!Array.isArray(rows)||rows.length>1)throw Error("bad_delivery");
        if(!rows.length){await finish(c,"skipped","no_longer_eligible");totals.skipped++;continue;}
        const job=rows[0];let body;
        try{if(job.job_id!==c.job_id)throw Error("wrong_job");body=buildCalendarMail(job,from);}
        catch{await finish(c,"failed","invalid_delivery");totals.failed++;continue;}
        const provider=await fetcher("https://api.resend.com/emails",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json",Authorization:"Bearer "+resendKey,
          "Idempotency-Key":"geokloud-calendar/"+c.job_id+"/"+job.sequence},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
        if(provider.ok){await finish(c,"sent",null);totals.sent++;}
        else if(provider.status===408||provider.status===429||provider.status>=500){await finish(c,"retry","provider_"+provider.status);totals.retried++;}
        else{await finish(c,"failed","provider_"+provider.status);totals.failed++;}
        await pause(750);
      }catch{try{await finish(c,"retry","delivery_error");totals.retried++;}catch{totals.failed++;}}
    }
    return response(totals);
  }catch{return response({error:"Class calendar worker unavailable"},503);}
}
