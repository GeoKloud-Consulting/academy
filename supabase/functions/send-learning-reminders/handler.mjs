// Daily learning digest. Reuses the existing trusted email-worker credential,
// Resend account, confirmed sender and fixed portal destination.
const PORTAL = "https://academy.geokloudconsulting.com/portal/";
const response = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
function tokenMatches(expected, supplied) {
  if (!/^[a-f0-9]{64}$/i.test(expected) || expected.length !== supplied.length) return false;
  let diff = 0;
  for (let i=0;i<expected.length;i++) diff |= expected.charCodeAt(i)^supplied.charCodeAt(i);
  return diff===0;
}
const email = {
  subject: "GeoKloud Academy — learning reminder",
  text: "You have upcoming learning activities, overdue weekly work or mentor reviews awaiting attention. Sign in to your Academy portal to check your progress and live sessions.\n\n"+PORTAL+"\n\nYou can turn off learning reminders in Performance / My progress.",
  html: '<div style="max-width:560px;font:15px/1.6 Arial,sans-serif;color:#26374e"><h2 style="color:#12345a">GeoKloud Academy · Learning reminder</h2><p>You have upcoming learning activities, overdue weekly work or mentor reviews awaiting attention. Sign in to your Academy portal to check your progress and live sessions.</p><p><a href="'+PORTAL+'" style="background:#153b96;border-radius:6px;color:white;padding:10px 16px;text-decoration:none">Open Academy portal</a></p><p style="color:#64748b;font-size:12px">Turn off learning reminders in Performance / My progress.</p></div>',
};
export async function handleLearningReminders(request, env, fetcher=fetch, pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))) {
  if(request.method!=="POST")return response({error:"Method not allowed"},405);
  if(!tokenMatches(env("CHAT_EMAIL_WORKER_SECRET")||"",request.headers.get("x-chat-notification-key")||""))
    return response({error:"Unauthorized"},401);
  const serviceKey=env("SUPABASE_SERVICE_ROLE_KEY")||"",
    supabaseUrl=(env("SUPABASE_URL")||"").replace(/\/$/,""),
    resendKey=env("RESEND_API_KEY")||"",from=env("CHAT_EMAIL_FROM")||"";
  if(!serviceKey||!supabaseUrl||!resendKey||!from||/[\r\n]/.test(from))return response({error:"Delivery not configured"},503);
  async function rpc(name,args){
    const r=await fetcher(supabaseUrl+"/rest/v1/rpc/"+name,{method:"POST",headers:{"Content-Type":"application/json",apikey:serviceKey,Authorization:"Bearer "+serviceKey},body:JSON.stringify(args),signal:AbortSignal.timeout(10000)});
    if(!r.ok)throw new Error("database_rpc_error");return r.json();
  }
  const totals={claimed:0,sent:0,retried:0,cancelled:0,failed:0},started=Date.now();
  async function finish(c,outcome,code){
    await rpc("finish_portal_learning_reminder",{p_job_id:c.job_id,p_token:c.token,p_outcome:outcome,p_error_code:code});
  }
  try {
    const claims=await rpc("claim_portal_learning_reminders",{p_limit:20});
    if(!Array.isArray(claims))throw new Error("bad_claims");totals.claimed=claims.length;
    for(const c of claims){
      try{
        if(Date.now()-started>45000){await finish(c,"retry","worker_budget");totals.retried++;continue;}
        const rows=await rpc("get_portal_learning_reminder_delivery",{p_job_id:c.job_id,p_token:c.token});
        if(!Array.isArray(rows))throw new Error("bad_delivery");
        if(!rows.length){await finish(c,"cancelled","no_longer_eligible");totals.cancelled++;continue;}
        const job=rows[0];
        if(job.job_id!==c.job_id||!/^\S+@\S+\.\S+$/.test(job.recipient_email)){await finish(c,"failed","invalid_delivery");totals.failed++;continue;}
        const provider=await fetcher("https://api.resend.com/emails",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+resendKey,"Idempotency-Key":"geokloud-learning/"+c.job_id},body:JSON.stringify({from,to:[job.recipient_email],...email}),signal:AbortSignal.timeout(10000)});
        if(provider.ok){await finish(c,"sent",null);totals.sent++;}
        else if(provider.status===408||provider.status===429||provider.status>=500){await finish(c,"retry","provider_"+provider.status);totals.retried++;}
        else{await finish(c,"failed","provider_"+provider.status);totals.failed++;}
        await pause(600);
      }catch{try{await finish(c,"retry","delivery_error");totals.retried++;}catch{totals.failed++;}}
    }
    return response(totals);
  }catch{return response({error:"Learning reminder worker unavailable"},503);}
}
