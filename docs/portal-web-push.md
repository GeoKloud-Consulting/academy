# GeoKloud Academy device notifications (Web Push)

This optional notification channel works with the existing installable portal for administrators, mentors and mentees. It is separate from chat email. It uses a browser push subscription and standard encrypted Web Push, not an app-store purchase or an additional notification provider account. Hosting/function usage remains subject to the existing project's quotas.

- Enable or disable **device alerts** in Chats. Permission is requested only after a click. Each browser/installed app must opt in separately.
- Direct conversations queue immediately (the scheduler runs every minute); cohort and mentor-group messages are combined per conversation/device into half-hour windows.
- On the lock screen, only generic text appears. Opening an alert focuses or opens the portal; sign in to read the messages. It does not expose names, room names or content.
- Signing out disables the device subscription; enable again after signing back in. Other devices and email are unchanged.
- On iPhone/iPad, add the portal to the Home Screen and use the installed web app. Use a supported, secure browser. Notification permission, OS settings, internet connectivity and browser push services determine actual delivery; delivery time/receipts are not guaranteed. Retry tags reduce duplicate visible alerts.

## Deployment (keep disabled until reviewed)

1. Apply `supabase/migrations/20261228010000_portal_chat_web_push.sql` in the Supabase SQL editor. Then run `supabase/tests/portal_chat_push_checks.sql` **before** any subscriptions or other push jobs exist. The assertions are rollback-only and never send alerts. Email mode is not changed.
2. On your own trusted terminal, generate a stable P-256 VAPID key pair:
   ```powershell
   $vapid = npx web-push@3.6.7 generate-vapid-keys --json | ConvertFrom-Json
   $vapid.publicKey
   ```
   Keep the private key safe; don't paste it into chat, SQL, GitHub or frontend code. Back up the key pair safely. A change to the key pair requires devices to unsubscribe and re-enroll.
3. Configure Edge secrets (use a monitored Academy email, not a personal placeholder). Generate a **separate random 64-character hexadecimal** worker token and save it securely:
   ```powershell
   $workerToken = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()
   $contact = Read-Host "Monitored Academy email address"
   npx supabase secrets set "CHAT_PUSH_VAPID_PUBLIC_KEY=$($vapid.publicKey)" "CHAT_PUSH_VAPID_PRIVATE_KEY=$($vapid.privateKey)" "CHAT_PUSH_VAPID_SUBJECT=mailto:$contact" "CHAT_PUSH_WORKER_SECRET=$workerToken" --project-ref lgcaqpunasfftxuzokrg
   ```
   Use the same worker token in Supabase Vault under `portal_chat_push_worker_secret`. Keep it distinct from the email worker token.
4. Deploy the independent worker:
   ```powershell
   npx supabase functions deploy send-chat-push-notifications --no-verify-jwt --project-ref lgcaqpunasfftxuzokrg
   ```
   JWT verification is disabled solely because the scheduler supplies a 256-bit shared token which the function verifies before claiming work. Do not expose the token to browser code.
5. Execute `supabase/operations/schedule_chat_push_notifications.sql`. It is independent of the email scheduler and sends no requests while push is disabled.
6. Once the frontend branch is previewed, enable test mode for one chosen test profile. **Only paste the public key**:
   ```sql
   update public.chat_push_configuration
   set vapid_public_key = 'PUBLIC_VAPID_KEY',
       mode = 'test',
       test_recipient_id = 'TEST_PROFILE_UUID'
   where singleton;
   ```
   With that account on the web app, open Chats, click Enable device alerts, grant permission, and send a message to it from another authorized account. Wait up to a minute for the scheduler plus provider delivery. Close the portal or put it in the background to test notification appearance. Send two group messages in the same half-hour window and verify a single summary. Test device disable, signing out, and sign-in to a different account.
7. Inspect only non-sensitive delivery status:
   ```sql
   select mode from public.chat_push_configuration;
   select kind,state,last_error_code,count(*)
   from public.chat_push_outbox group by 1,2,3 order by 1,2,3;
   ```
   A sent state means the push service accepted the request, not that a device displayed it. Never export endpoint URLs or encryption keys.
8. After testing and approving release, merge the frontend branch, then explicitly enable live push:
   ```sql
   update public.chat_push_configuration
   set mode='live',test_recipient_id=null where singleton;
   ```
   Users must still opt in by device. To stop new and queued dispatch:
   ```sql
   update public.chat_push_configuration set mode='disabled' where singleton;
   update public.chat_push_outbox set state='cancelled',claim_token=null,lease_until=null
   where state in ('pending','processing');
   ```
   Requests already sent to a browser service cannot be recalled. Notifications contain no private content. Invalid/expired endpoints (404/410) are deleted automatically, with their queued jobs. Old completed jobs are cleaned up by the worker. If a browser reports a device registration limit, disable an unused device; a maximum of 10 active subscriptions per account guards against abuse.

## Verification

`node tests/portal-push.test.cjs` covers browser UI, service worker event handling, and a mocked worker. It does not deliver a real browser notification or execute PostgreSQL. Run the rollback SQL test and real preview-device checks before enabling live mode.
