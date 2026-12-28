# Academy performance and accountability

## Attendance rule

- Attendance is derived automatically from published weekly tasks and their recorded approvals. There is **no independent roll call**.
- For a given mentee and week, all applicable published cohort-wide and assigned-group tasks must be approved (or final submitted) before the week counts as attended. Approved historical work remains evidence even if a lesson is later unpublished.
- No published task means no attendance week. Weeks with no configured due date or with future deadlines are not counted as missed; submitted work waiting solely on mentor review is not a missed week. The attendance rate is approved weeks divided by assessed weeks: approved weeks plus past-deadline weeks requiring mentee action. Pending mentor assignment or inactive enrolment/account does not incur an overdue flag.
- Default deadline is midnight WAT after the final day of the numbered week, based on cohort start date. Administrators can set a custom date per cohort/week; blank restores the default. A missing start date and missing override means no assumed deadline.
- The default review threshold is two overdue weeks, configurable per cohort. Flags are evidence for human review, not automatic deactivation.

## Roles and features

- Mentees: own progress, week-by-week evidence, assigned mentor evaluation, personal payback status, email preference.
- Mentors: assigned groups only, learner progress, completed sessions and review turnaround, private evaluations of assigned mentees, own payback status, CSV export, email preference. Mark a conducted session as completed by editing it after its end time. This has no effect on task-based attendance.
- Administrators: all-cohort metrics, cohort drill-down, at-risk case notes and recommendation status, mentor performance, CSV reports, private feedback, deadline configuration, graduation-confirmed payback register. To assign payback, first create/assign the mentor account to a later cohort in User management; then link the graduate and account. No automatic promotion, certificate, commendation or deactivation occurs.
- Evaluations are visible only to the author and administrators. Neither the evaluation subject nor unrelated mentors/mentees can read them. Administrative notes and payback notes are admin-only. All records are protected by restricted RPCs. Permanent account deletion is blocked if programme history exists.

## Deployment (Supabase project lgcaqpunasfftxuzokrg)

1. Apply the following migrations in order, only once:
   - `supabase/migrations/20261228050000_portal_performance_and_accountability.sql`
   - `supabase/migrations/20261228060000_portal_learning_reminders.sql`
2. Run rollback-only `supabase/tests/portal_performance_checks.sql` against an existing active test mentor/mentee pair. It verifies multiple tasks per week, mentor delay, scope, privacy and reminder opt-out. Run the existing `portal_weekly_task_approval_checks.sql` too.
3. Run `node tests/portal-performance.test.cjs`, `node tests/learning-reminder-worker.test.mjs`, `node tests/workspace-navigation.test.cjs`.
4. Deploy `manage-portal-users` again because the permanent-deletion dependency review now includes performance history.
5. Deploy the new `send-learning-reminders` function with `--no-verify-jwt`; the server validates the existing 64-character chat email worker secret before any database/provider access. The worker uses the existing `RESEND_API_KEY`, `CHAT_EMAIL_FROM`, `CHAT_EMAIL_WORKER_SECRET` and Vault secret `portal_chat_email_worker_secret`. No secret values belong in Git.
6. Run `supabase/operations/schedule_learning_reminders.sql`. The cron job runs every 15 minutes from 09:00 to 18:45 WAT. The config stays **off** until enabled explicitly.
7. Choose a consenting test recipient (active mentor or mentee with a confirmed email and an eligible upcoming session, overdue task, or waiting review). In SQL Editor:
   ```sql
   update public.portal_learning_reminder_config
      set mode='test',test_recipient_id='REPLACE_WITH_TEST_PROFILE_UUID'
    where singleton;
   ```
   Verify actual delivery and outbox state (no recipient details or secrets need to be pasted into chat):
   ```sql
   select state,count(*) from public.portal_learning_reminder_outbox group by state;
   ```
   Once verified, enable live delivery:
   ```sql
   update public.portal_learning_reminder_config set mode='live',test_recipient_id=null where singleton;
   ```
   To stop emails: `update public.portal_learning_reminder_config set mode='off',test_recipient_id=null where singleton;`
8. Merge only after checking the feature preview using real admin, mentor and mentee accounts.

The digest sends at most one email per eligible account per WAT calendar day. It rechecks activity, confirmed email, role, config and opt-out immediately before delivery. Email contains a generic reminder and the fixed portal destination, never private submissions or evaluation details. Retries use a stable provider idempotency key. Reminder emails share the current Resend quota with chat email, so leave delivery off until a controlled test and quota review.

No certificate or commendation generation in this release.
