# Academy class calendar invitations

Newly scheduled future classes automatically generate individual calendar emails for active confirmed-email mentees and mentors with access to the session. Group sessions target only that group’s assigned mentor and enrolled mentees. Cohort-wide sessions target that cohort’s eligible mentors and mentees. No historical session backfill is performed; materially editing an existing future class starts tracking it. No changes to attendance, class scheduling, or task approvals.

The existing learning email preference turns off both daily reminders and calendar notices. No new API keys, calendar OAuth permissions, public storage buckets, or paid provider are required. Each message has a small calendar file, dates in WAT, and a fixed authenticated portal link. Meeting URLs/passwords and other participants’ addresses never appear in the message or attachment. Stable event UID, increasing sequence, and REQUEST/CANCEL methods allow supporting calendar clients to update the original event. Attachment import behavior varies by email/calendar client; continued use of the same sender address is important. If a calendar imports a separate copy or ignores a cancellation, delete the old entry manually. No direct write to a recipient’s calendar is attempted.

A separate worker runs every five minutes (including weekends); classes scheduled extremely close to their start may not receive an invitation before it begins. Backlogs, delivery errors and email quotas may delay delivery. Requests stop at the scheduled start time; cancellations go only to accounts that may have received a still-relevant prior request and remain eligible for mail. If an account changes groups, the former participant receives only a neutral cancellation of the previously sent slot, never the new group’s information. If the recipient opts out or becomes inactive, future notices are suppressed. Rapid edits coalesce before delivery. The tracked event and per-recipient queue are automatically pruned after the last relevant slot plus 30 days when the worker runs; no addresses are retained in the queue.

## Deployment and controlled test

1. From the feature branch, apply only `supabase/migrations/20261228090000_portal_class_calendar_invitations.sql` once in the Supabase SQL Editor (project `lgcaqpunasfftxuzokrg`). This creates an off-by-default config, private queue, tracked events, restricted service-role RPCs and live-session trigger.
2. Run `supabase/tests/portal_class_calendar_checks.sql` in the SQL Editor. It uses existing assigned test accounts and rolls back all changes, with no real mail.
3. Run `node tests/class-calendar-worker.test.mjs`.
4. Deploy:
   ```powershell
   npx supabase functions deploy send-class-calendar-invitations --no-verify-jwt --project-ref lgcaqpunasfftxuzokrg
   ```
   Reuses `CHAT_EMAIL_WORKER_SECRET`, `RESEND_API_KEY`, `CHAT_EMAIL_FROM` and the existing Vault secret `portal_chat_email_worker_secret`. Never paste credentials into chat. No existing worker redeployment.
5. Run `supabase/operations/schedule_class_calendar_invitations.sql` once. The config is still off.
6. In the existing portal, schedule a clearly labelled future **TEST ONLY - Calendar invitation** group class in a group with a consenting test recipient (mentor or confirmed-email mentee). Make certain their learning email preference is on. Get that session ID (restrict to the exact class created) and open the named test setting:
   ```sql
   select id, title, starts_at from public.live_sessions
   where title='TEST ONLY - Calendar invitation' and starts_at>now();
   ```
   ```sql
   update public.portal_class_calendar_config
   set mode='test',test_recipient_id='REPLACE_WITH_TEST_PROFILE_UUID',
       test_session_id='REPLACE_WITH_TEST_SESSION_UUID'
   where singleton;
   ```
   Only this class AND recipient are eligible for email. Allow up to five minutes for the worker. Verify that the inbox contains the calendar attachment; open it in the recipient's preferred calendar. Check the queue without revealing recipient emails:
   ```sql
   select action,sequence,state,last_error_code from public.portal_class_calendar_outbox
    where session_id=(select test_session_id from public.portal_class_calendar_config where singleton);
   ```
7. Reschedule that class and verify the updated invitation has the new time. Then cancel/delete the test class and verify the cancellation email. Wait for cancellation delivery before proceeding. Confirm calendar-client behavior in the controlled test; a manual import may require manual correction. Clean up the test class. Do not enable live if the test is unsuccessful.
8. Review the Resend shared quota before enabling live. Merge the frontend preference label after testing; then enable only if desired:
   ```sql
   update public.portal_class_calendar_config
   set mode='live',test_recipient_id=null,test_session_id=null where singleton;
   ```
   To pause: `update public.portal_class_calendar_config set mode='off',test_recipient_id=null,test_session_id=null where singleton;`
   Future sessions created or materially changed since the migration are eligible when live mode is enabled; verify any test class was deleted or cancelled before live mode.
9. To diagnose without revealing addresses, use the grouped status:
   ```sql
   select action,state,last_error_code,count(*) from public.portal_class_calendar_outbox group by action,state,last_error_code;
   ```

Class invitations consume the existing email provider quota per recipient per class version. Delivery states record provider acceptance rather than guaranteed inbox receipt. Existing learning reminder and chat email schedules are unaffected.
