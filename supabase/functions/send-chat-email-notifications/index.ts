// Invoked by a trusted scheduler, never from a signed-in user's browser.
// No provider calls are made before the secret and configuration are valid.
const PORTAL_URL = "https://academy.geokloudconsulting.com/portal/";
const RESEND_URL = "https://api.resend.com/emails";
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const clean = (s: unknown, fallback: string) => typeof s === "string" && s.trim()
  ? s.replace(/[\r\n]+/g, " ").trim().slice(0, 160) : fallback;
const htmlEntities: Record<string,string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, ch => htmlEntities[ch] || ch);
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function tokenMatches(expected: string, supplied: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expected) || supplied.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return diff === 0;
}
type Claim = { job_id: string; token: string };
type Delivery = {
  job_id: string; recipient_email: string; recipient_name: string; sender_name: string;
  conversation_name: string; notification_kind: "direct" | "group"; message_count: number;
};

function emailContent(job: Delivery) {
  const name = clean(job.recipient_name, "Academy member");
  const sender = clean(job.sender_name, "an Academy member");
  const room = clean(job.conversation_name, "your group");
  const count = Math.max(1, Math.floor(Number(job.message_count) || 1));
  const heading = job.notification_kind === "group"
    ? `You have ${count} new group message${count === 1 ? "" : "s"}`
    : `You have a new message from ${sender}`;
  const detail = job.notification_kind === "group" ? `Conversation: ${room}.\n\n` : "";
  const footer = "You can turn off email notifications in the Chats settings in your portal.";
  return {
    subject: heading,
    text: `Hello ${name},\n\n${heading}.\n\n${detail}Sign in to your GeoKloud Academy portal to read and respond.\n\n${PORTAL_URL}\n\n${footer}\nGeoKloud Academy`,
    html: `<div style="max-width:560px;margin:24px auto;font:15px/1.6 Arial,sans-serif;color:#25334b"><div style="background:#12345a;color:white;padding:18px 22px;font-size:19px;font-weight:bold;border-radius:10px 10px 0 0">GeoKloud Academy</div><div style="border:1px solid #dce5ef;border-top:0;padding:24px;border-radius:0 0 10px 10px"><p>Hello ${escapeHtml(name)},</p><h2 style="color:#12345a;font-size:20px;margin:12px 0">${escapeHtml(heading)}</h2>${detail ? `<p>Conversation: ${escapeHtml(room)}</p>` : ""}<p>Sign in to your GeoKloud Academy portal to read and respond.</p><p style="margin:24px 0"><a href="${PORTAL_URL}" style="background:#1e6fd9;color:white;text-decoration:none;padding:12px 20px;border-radius:7px;display:inline-block;font-weight:bold">Open Portal</a></p><p style="font-size:12px;color:#64748b;border-top:1px solid #e3eaf2;padding-top:14px">${escapeHtml(footer)}</p></div></div>`,
  };
}

Deno.serve(async request => {
  if (request.method !== "POST") return response({ error: "Method not allowed" }, 405);
  const expected = Deno.env.get("CHAT_EMAIL_WORKER_SECRET") || "";
  if (!tokenMatches(expected, request.headers.get("x-chat-notification-key") || "")) {
    return response({ error: "Unauthorized" }, 401);
  }
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const resendKey = Deno.env.get("RESEND_API_KEY") || "";
  const from = Deno.env.get("CHAT_EMAIL_FROM") || "";
  // Fail closed, before claiming any database jobs, if delivery is not configured.
  if (!supabaseUrl || !serviceKey || !resendKey || !from || /[\r\n]/.test(from)) {
    return response({ error: "Delivery not configured" }, 503);
  }

  async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
    const result = await fetch(supabaseUrl + "/rest/v1/rpc/" + name, {
      method: "POST", headers: {
        "Content-Type": "application/json", apikey: serviceKey,
        Authorization: "Bearer " + serviceKey,
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) throw new Error("database_rpc_error");
    return result.json();
  }

  const totals = { claimed: 0, sent: 0, retried: 0, cancelled: 0, failed: 0 };
  const started = Date.now();
  async function finish(claim: Claim, outcome: "sent" | "retry" | "cancelled" | "failed", code: string | null) {
    await rpc("finish_chat_email_job", { p_job_id: claim.job_id, p_token: claim.token,
      p_outcome: outcome, p_error_code: code });
  }

  try {
    const claims = await rpc("claim_chat_email_jobs", { p_limit: 25 }) as Claim[];
    if (!Array.isArray(claims)) throw new Error("database_rpc_error");
    totals.claimed = claims.length;
    for (const claim of claims) {
      try {
        // A lease prevents concurrent workers from sending the same job.
        // Before calling the provider, the database rechecks the intended
        // recipient's current access, preference, confirmation and test mode.
        if (Date.now() - started > 45000) {
          await finish(claim, "retry", "worker_time_budget");
          totals.retried++;
          continue;
        }
        const rows = await rpc("get_chat_email_delivery", {
          p_job_id: claim.job_id, p_token: claim.token,
        }) as Delivery[];
        if (!Array.isArray(rows)) throw new Error("database_rpc_error");
        if (!rows.length) {
          await finish(claim, "cancelled", "no_longer_eligible"); totals.cancelled++; continue;
        }
        const job = rows[0];
        if (job.job_id !== claim.job_id || typeof job.recipient_email !== "string" ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(job.recipient_email) ||
          !["direct", "group"].includes(job.notification_kind)) {
          await finish(claim, "failed", "invalid_delivery"); totals.failed++; continue;
        }
        const payload = { from, to: [job.recipient_email], ...emailContent(job) };
        const provider = await fetch(RESEND_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json", Authorization: "Bearer " + resendKey,
            "Idempotency-Key": "geokloud-chat/" + claim.job_id,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(10000),
        });
        if (provider.ok) {
          await finish(claim, "sent", null); totals.sent++;
        } else if (provider.status === 429 || provider.status === 408 || provider.status >= 500) {
          await finish(claim, "retry", "provider_" + provider.status); totals.retried++;
        } else {
          // Permanent errors (including an idempotency conflict) need operator
          // attention, not an automatic attempt with a different key.
          await finish(claim, "failed", "provider_" + provider.status); totals.failed++;
        }
        // Pace provider requests. Quotas may be lower; 429s are retried.
        await sleep(600);
      } catch {
        // No email address, message content, provider body or token is logged.
        // Stable provider idempotency also covers uncertain send outcomes.
        try { await finish(claim, "retry", "delivery_error"); totals.retried++; }
        catch { totals.failed++; } // Lease expiry permits a subsequent attempt.
      }
    }
    return response(totals);
  } catch {
    return response({ error: "Notification worker unavailable" }, 503);
  }
});
