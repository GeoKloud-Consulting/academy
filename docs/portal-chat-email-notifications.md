# Portal chat email notifications

The portal has one opt-out preference per account in the chat conversation list. Direct messages (including private replies and administrator support) are queued immediately and normally dispatched on a one-minute schedule. Group chats produce one summary per recipient, room and 30-minute bucket. Emails contain a sender name or group/count and a portal link, not chat message contents. The existing access rules are checked both at enqueue time and before delivery.

The migration starts with delivery **disabled**. No existing messages are backfilled, and it does not send email or create a scheduled job automatically. This avoids accidental notifications during setup.

## 1. Database

Run in the Academy Supabase SQL Editor:

- `supabase/migrations/20261228000000_portal_chat_email_notifications.sql`
- `supabase/tests/portal_chat_role_directory_checks.sql`
- `supabase/tests/portal_private_reply_checks.sql`
- `supabase/tests/portal_chat_email_notification_checks.sql`

The notification test uses eligible existing accounts and rolls back all test messages, settings and jobs. If no eligible pair exists, the notice explains that a real controlled test is still necessary. Existing chat authorization tests are included because this migration shares the same authorization predicate with the worker.

## 2. Configure the sender and worker

Create a Resend sending-only API key limited to an Academy-verified domain. Configure these Edge Function secrets in the existing Academy Supabase project:

- `RESEND_API_KEY`: the provider's sending-only API key.
- `CHAT_EMAIL_FROM`: a verified sender such as `GeoKloud Academy <notifications@geokloudconsulting.com>` (use an actual domain verified in the provider).
- `CHAT_EMAIL_WORKER_SECRET`: a random 64-character hexadecimal token shared only with the scheduler.

Generate the worker token on your computer (PowerShell):

```powershell
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$rng.Dispose()
$chatEmailWorkerSecret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
$chatEmailWorkerSecret | Set-Clipboard
```

Do not paste keys into GitHub or ChatGPT. In the Supabase Vault, create a secret named `portal_chat_email_worker_secret` with the exact same worker token. The scheduler reads the token from Vault instead of putting it in the SQL job or exposing it to the browser. The function is authenticated by this token, not a user JWT.

Deploy only the notification worker:

```powershell
npx supabase functions deploy send-chat-email-notifications --no-verify-jwt --remote=lgcaqpunasfftxuzokrg
```

## 3. Schedule and controlled test

Execute `supabase/operations/schedule_chat_email_notifications.sql` after the function and Vault secret are configured. It uses Supabase Cron and pg_net once a minute. No requests run while delivery mode is disabled.

Choose a **test account whose inbox you control**, with a confirmed sign-in email. Set test mode by exact account ID (use the Academy admin account list or SQL Editor to resolve it). Example, replace the placeholder with the test email:

```sql
update public.chat_email_configuration
set mode='test',test_recipient_id=(
  select id from public.profiles
  where lower(email)=lower('YOUR-CONTROLLED-TEST-ACCOUNT@example.com')
)
where singleton;
```

Only that account receives email in test mode. It must be an eligible chat participant, have email notifications enabled and have a confirmed Supabase Auth email. Use another permitted account to send a direct message and a few group messages. A direct notification should be delivered on the next minute tick; group notifications are scheduled for the next half-hour boundary. Verify the mailbox, privacy-safe content, access and opt-out behavior. Use the aggregate diagnostic query below rather than sharing recipient emails.

```sql
select kind,state,last_error_code,count(*) as jobs
from public.chat_email_outbox
group by kind,state,last_error_code
order by kind,state;
```

If desired, advance only the test recipient's pending group jobs for the first test rather than waiting 30 minutes:

```sql
update public.chat_email_outbox o
set available_at=now()
from public.chat_email_configuration c
where c.singleton and c.mode='test' and o.recipient_id=c.test_recipient_id
  and o.kind='group' and o.state='pending';
```

The test mode remains limited even if the test user's account is deleted.

## 4. Release or pause

Once the controlled test is approved, enable live notifications for newly sent messages:

```sql
update public.chat_email_configuration set mode='live',test_recipient_id=null where singleton;
```

The feature does not email anyone without current group/direct-chat access. Users can turn notifications off in the portal chat list; opting out cancels their queued jobs. A message already handed to the email provider cannot be recalled. Send times are approximate and provider quotas/delays can affect delivery. The worker retries temporary failures with leases and a stable provider idempotency key, then marks exhausted or expired jobs failed. Terminal job metadata is retained for seven days.

Pause delivery without affecting chat:

```sql
update public.chat_email_configuration set mode='disabled',test_recipient_id=null where singleton;
```

## Local checks

```powershell
node --check portal/chat.js
node tests/chat-directory.test.cjs
node tests/chat-private-reply.test.cjs
node tests/chat-email-worker.test.cjs
```

The worker test requires Node 22.13+ for TypeScript stripping. All local tests use mocks; database and provider integration must be verified on the Academy project before live mode.
