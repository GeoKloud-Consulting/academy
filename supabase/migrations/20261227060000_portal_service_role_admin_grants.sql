-- The manage-portal-users Edge Function uses the service-role client after
-- authenticating the caller and checking their active administrator profile.
-- BYPASSRLS does not replace PostgreSQL table privileges. Give only the
-- service_role the operations already required by the existing admin API.
-- Do not grant access to anon or authenticated, and do not change RLS policies.

begin;

-- Read operations for user, cohort and group validation, plus the permanent
-- deletion dependency review. In particular, memberships was missing SELECT.
grant select on table
  public.profiles,
  public.cohorts,
  public.memberships,
  public.mentor_assignments,
  public.mentor_groups,
  public.mentor_group_memberships,
  public.chat_rooms,
  public.chat_messages,
  public.lessons,
  public.learning_resources,
  public.live_sessions,
  public.recordings
to service_role;

-- Existing account-management endpoints update profiles.
grant update on table public.profiles to service_role;

-- Preserve the existing administrator enrol/remove endpoints. Group writes
-- continue to run through portal_save_mentee_assignment, not a new grant.
grant insert, update, delete on table public.memberships to service_role;
grant insert, delete on table public.mentor_assignments to service_role;

commit;
