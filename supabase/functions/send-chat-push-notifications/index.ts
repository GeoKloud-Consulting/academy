// Scheduler-only Edge Function. Encryption/signing uses standard Web Push;
// outbound network calls are explicitly constrained to browser push services.
import webpush from "npm:web-push@3.6.7";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: {"Content-Type":"application/json","Cache-Control":"no-store"},
});
function tokenMatches(expected: string, supplied: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expected) || supplied.length !== expected.length) return false;
  let diff = 0;
  for (let i=0;i<expected.length;i++) diff |= expected.charCodeAt(i)^supplied.charCodeAt(i);
  return diff===0;
}
function allowedEndpoint(value: string): boolean {
  if (typeof value!=="string" || value.length>2048 || /[\s\x00-\x1f\x7f#\\]/.test(value)) return false;
  try {
    const u = new URL(value);
    if (u.protocol!=="https:" || u.username || u.password || u.port || u.hash ||
        !value.startsWith("https://"+u.hostname+"/")) return false;
    const h = u.hostname;
    return (h==="fcm.googleapis.com" && /^\/(fcm\/send|wp)\/[^/]/.test(u.pathname))
      || (h==="updates.push.services.mozilla.com" && /^\/wpush\/[^/]/.test(u.pathname))
      || (/^(?:[a-z0-9-]+\.)*push\.apple\.com$/.test(h) && u.pathname.length>1)
      || (/^(?:[a-z0-9-]+\.)+notify\.windows\.com$/.test(h) && u.pathname.length>1);
  } catch { return false; }
}
type Claim={job_id:string;token:string};
type Delivery={job_id:string;endpoint:string;p256dh:string;auth_secret:string;vapid_public_key:string;
  notification_kind:"direct"|"group";message_count:number};

Deno.serve(async request => {
  if (request.method!=="POST") return reply({error:"Method not allowed"},405);
  if (!tokenMatches(Deno.env.get("CHAT_PUSH_WORKER_SECRET")||"",request.headers.get("x-chat-push-key")||""))
    return reply({error:"Unauthorized"},401);
  const url=(Deno.env.get("SUPABASE_URL")||"").replace(/\/$/,"");
  const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
  const publicKey=Deno.env.get("CHAT_PUSH_VAPID_PUBLIC_KEY")||"";
  const privateKey=Deno.env.get("CHAT_PUSH_VAPID_PRIVATE_KEY")||"";
  const subject=Deno.env.get("CHAT_PUSH_VAPID_SUBJECT")||"";
  if (!url || !serviceKey || !/^B[A-Za-z0-9_-]{86}$/.test(publicKey) ||
    !/^[A-Za-z0-9_-]{43}$/.test(privateKey) || !/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject))
    return reply({error:"Delivery not configured"},503);
  try { webpush.setVapidDetails(subject,publicKey,privateKey); }
  catch { return reply({error:"Delivery not configured"},503); }

  async function rpc(name:string,args:Record<string,unknown>):Promise<unknown> {
    const result=await fetch(url+"/rest/v1/rpc/"+name,{
      method:"POST",headers:{"Content-Type":"application/json",apikey:serviceKey,Authorization:"Bearer "+serviceKey},
      body:JSON.stringify(args),signal:AbortSignal.timeout(7000),redirect:"error",
    });
    if (!result.ok) throw new Error("database_rpc_error");
    return result.json();
  }
  const totals={claimed:0,sent:0,retried:0,cancelled:0,failed:0,expired:0};
  const finish=(claim:Claim,outcome:string,code:string|null) =>
    rpc("finish_chat_push_job",{p_job_id:claim.job_id,p_token:claim.token,p_outcome:outcome,p_error_code:code});
  const started=Date.now();
  try {
    const claims=await rpc("claim_chat_push_jobs",{p_limit:8}) as Claim[];
    totals.claimed=claims.length;
    for (const claim of claims) {
      if (Date.now()-started>38000) break; // Unprocessed leases recover automatically.
      try {
        const rows=await rpc("get_chat_push_delivery",{p_job_id:claim.job_id,p_token:claim.token}) as Delivery[];
        const job=rows[0];
        if (!job) { await finish(claim,"cancelled","access_revoked");totals.cancelled++;continue; }
        if (job.vapid_public_key!==publicKey) {
          await finish(claim,"retry","key_mismatch");totals.retried++;continue;
        }
        if (!allowedEndpoint(job.endpoint)) {
          await finish(claim,"failed","unsupported_endpoint");totals.failed++;continue;
        }
        const topic=claim.job_id.replace(/-/g,"");
        if (!/^[a-f0-9]{32}$/.test(topic)) {await finish(claim,"failed","invalid_job");totals.failed++;continue;}
        // No sender names, text, room labels or URLs are sent to the browser.
        let details;
        try {
          details=webpush.generateRequestDetails({endpoint:job.endpoint,keys:{p256dh:job.p256dh,auth:job.auth_secret}},
            JSON.stringify({kind:job.notification_kind==="group"?"group":"direct",job:topic}),
            {TTL:900,urgency:job.notification_kind==="direct"?"high":"normal",topic,contentEncoding:"aes128gcm",
              vapidDetails:{subject,publicKey,privateKey}});
        } catch {
          await finish(claim,"failed","invalid_subscription");totals.failed++;continue;
        }
        // Generate encrypted request locally. Never follow provider redirects;
        // never forward Supabase credentials to the push service.
        const provider=await fetch(job.endpoint,{method:"POST",headers:details.headers,
          body:new Uint8Array(details.body),redirect:"error",signal:AbortSignal.timeout(8000)});
        const code="provider_"+provider.status;
        if (provider.ok) { await finish(claim,"sent",null);totals.sent++; }
        else if (provider.status===404 || provider.status===410) {
          await finish(claim,"expired_subscription",code);totals.expired++;
        } else if (provider.status===408 || provider.status===429 || provider.status>=500) {
          await finish(claim,"retry",code);totals.retried++;
        } else {
          await finish(claim,"failed",code);totals.failed++;
        }
      } catch {
        // Never log a subscription URL, keys, provider body, or user data.
        try { await finish(claim,"retry","delivery_error");totals.retried++; }
        catch { totals.failed++; }
      }
    }
    return reply(totals);
  } catch { return reply({error:"Push worker unavailable"},503); }
});
