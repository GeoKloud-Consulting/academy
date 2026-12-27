-- GeoKloud Academy learning structure, WAT scheduling and administrator record permissions.
-- Idempotent migration; preserve existing learner/mentor SELECT policies.

-- Weekly lesson structure. Keep sort_order for backwards compatibility.
alter table public.lessons
  add column if not exists week_number integer,
  add column if not exists weekly_task text;

update public.lessons
set week_number = greatest(1, least(104, coalesce(sort_order, 0) + 1))
where week_number is null;

alter table public.lessons
  alter column week_number set default 1,
  alter column week_number set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.lessons'::regclass
      and conname = 'lessons_week_number_positive'
  ) then
    alter table public.lessons
      add constraint lessons_week_number_positive check (week_number between 1 and 104);
  end if;
end $$;

create index if not exists lessons_cohort_group_week_idx
  on public.lessons(cohort_id, group_id, week_number);

comment on column public.lessons.week_number is 'Academy teaching week, starting at 1.';
comment on column public.lessons.weekly_task is 'Task or assignment for this teaching week.';

-- Validate existing scheduled sessions before installing the global exclusion rule.
do $$
begin
  if exists (
    select 1
    from public.live_sessions
    where status = 'scheduled'
      and (starts_at is null or ends_at is null or ends_at <= starts_at)
  ) then
    raise exception 'Scheduled sessions contain missing or invalid start/end times. Correct them before applying the scheduling constraint.';
  end if;

  if exists (
    select 1
    from public.live_sessions a
    join public.live_sessions b
      on a.id < b.id
     and a.status = 'scheduled'
     and b.status = 'scheduled'
     and tstzrange(a.starts_at, a.ends_at, '[)') && tstzrange(b.starts_at, b.ends_at, '[)')
  ) then
    raise exception 'Existing scheduled live sessions overlap. Resolve those clashes before applying the global scheduling constraint.';
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.live_sessions'::regclass
      and conname = 'live_sessions_no_scheduled_overlap'
  ) then
    alter table public.live_sessions
      add constraint live_sessions_no_scheduled_overlap
      exclude using gist (
        tstzrange(starts_at, ends_at, '[)') with &&
      )
      where (status = 'scheduled');
  end if;
end $$;

comment on column public.live_sessions.starts_at is 'Session start instant; portal displays and accepts times in Africa/Lagos (WAT, UTC+01:00).';
comment on column public.live_sessions.ends_at is 'Session end instant; portal displays and accepts times in Africa/Lagos (WAT, UTC+01:00).';

-- Grant table privileges. Existing SELECT policies remain responsible for
-- mentor/mentee visibility; administrator policy adds full administrator access.
grant select, insert, update, delete on public.programmes, public.cohorts to authenticated;
alter table public.programmes enable row level security;
alter table public.cohorts enable row level security;

-- Programmes: administrators may perform all operations.
drop policy if exists portal_admin_manage_programmes on public.programmes;
create policy portal_admin_manage_programmes
  on public.programmes for all to authenticated
  using (public.is_portal_admin())
  with check (public.is_portal_admin());

-- Restrict writes independently; do not add a restrictive SELECT policy.
drop policy if exists portal_admin_guard_programmes on public.programmes;
drop policy if exists portal_admin_insert_programmes on public.programmes;
create policy portal_admin_insert_programmes
  on public.programmes as restrictive for insert to authenticated
  with check (public.is_portal_admin());

drop policy if exists portal_admin_update_programmes on public.programmes;
create policy portal_admin_update_programmes
  on public.programmes as restrictive for update to authenticated
  using (public.is_portal_admin())
  with check (public.is_portal_admin());

drop policy if exists portal_admin_delete_programmes on public.programmes;
create policy portal_admin_delete_programmes
  on public.programmes as restrictive for delete to authenticated
  using (public.is_portal_admin());

-- Cohorts: same model; existing mentor/mentee SELECT visibility is preserved.
drop policy if exists portal_admin_manage_cohorts on public.cohorts;
create policy portal_admin_manage_cohorts
  on public.cohorts for all to authenticated
  using (public.is_portal_admin())
  with check (public.is_portal_admin());

drop policy if exists portal_admin_guard_cohorts on public.cohorts;
drop policy if exists portal_admin_insert_cohorts on public.cohorts;
create policy portal_admin_insert_cohorts
  on public.cohorts as restrictive for insert to authenticated
  with check (public.is_portal_admin());

drop policy if exists portal_admin_update_cohorts on public.cohorts;
create policy portal_admin_update_cohorts
  on public.cohorts as restrictive for update to authenticated
  using (public.is_portal_admin())
  with check (public.is_portal_admin());

drop policy if exists portal_admin_delete_cohorts on public.cohorts;
create policy portal_admin_delete_cohorts
  on public.cohorts as restrictive for delete to authenticated
  using (public.is_portal_admin());

notify pgrst, 'reload schema';
