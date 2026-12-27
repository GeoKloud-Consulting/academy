-- Only the authenticated admin Edge Function may invoke this transaction.
-- No existing RLS policies or room access permissions are changed.
begin;

create or replace function public.portal_save_mentee_assignment(
  p_admin_id uuid,
  p_mentee_id uuid,
  p_cohort_id uuid,
  p_group_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Recheck authority inside the transaction, rather than trusting a browser ID.
  perform 1 from public.profiles
  where id = p_admin_id and role = 'administrator'
    and account_status = 'active' and must_change_password is false
  for share;
  if not found then
    raise exception 'Active administrator access is required.' using errcode = '42501';
  end if;

  perform 1 from public.profiles
  where id = p_mentee_id and role = 'mentee' and account_status = 'active'
  for share;
  if not found then
    raise exception 'Select an active mentee account.' using errcode = '22023';
  end if;

  perform 1 from public.cohorts
  where id = p_cohort_id and status <> 'archived'
  for share;
  if not found then
    raise exception 'Select a valid, non-archived cohort.' using errcode = '22023';
  end if;

  if p_group_id is not null then
    perform 1 from public.mentor_groups
    where id = p_group_id and cohort_id = p_cohort_id
    for share;
    if not found then
      raise exception 'The selected group does not belong to this cohort.' using errcode = '22023';
    end if;
  end if;

  -- The confirmed unique (cohort_id, mentee_id) constraint serializes concurrent enrolments.
  insert into public.memberships (cohort_id, mentee_id, status)
  values (p_cohort_id, p_mentee_id, 'active')
  on conflict (cohort_id, mentee_id)
  do update set status = 'active'
  where memberships.status is distinct from 'active';

  -- Even a no-op enrolment locks the conflicting row until transaction completion.
  -- A blank group deliberately clears only this cohort's group, not the enrolment.
  if p_group_id is null then
    delete from public.mentor_group_memberships
    where cohort_id = p_cohort_id and mentee_id = p_mentee_id;
  else
    insert into public.mentor_group_memberships (cohort_id, group_id, mentee_id, assigned_by)
    values (p_cohort_id, p_group_id, p_mentee_id, p_admin_id)
    on conflict (cohort_id, mentee_id)
    do update set group_id = excluded.group_id, assigned_by = excluded.assigned_by
    where mentor_group_memberships.group_id is distinct from excluded.group_id;
  end if;
end;
$$;

revoke all on function public.portal_save_mentee_assignment(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.portal_save_mentee_assignment(uuid, uuid, uuid, uuid)
  to service_role;

commit;
