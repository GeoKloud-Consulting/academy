-- Make assigned published tasks discoverable even before a mentor signs in.
-- Allow author-scoped content management without removing learner work.
begin;

create or replace function public.portal_task_group(p_lesson uuid,p_mentee uuid)
returns uuid language sql stable security definer set search_path='' as $$
  select g.id from public.lessons l
  join public.mentor_group_memberships gm on gm.cohort_id=l.cohort_id and gm.mentee_id=p_mentee
  join public.mentor_groups g on g.id=gm.group_id and g.cohort_id=l.cohort_id
  where l.id=p_lesson and (l.group_id is null or l.group_id=g.id)
    and public.portal_chat_mentee_enrolled(p_mentee,l.cohort_id)
    and public.portal_chat_mentor_assigned(g.lead_mentor_id,l.cohort_id)
  limit 1;
$$;

create or replace function public.list_weekly_task_workspace(p_cohort uuid,p_group uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_role text:=public.portal_task_actor(auth.uid()); v_form text; v_entries jsonb;
begin
  if v_role is null then raise exception 'Active portal account required' using errcode='42501'; end if;
  if v_role='mentor' and (p_group is null or not exists(select 1 from public.mentor_groups g
    where g.id=p_group and g.cohort_id=p_cohort and g.lead_mentor_id=auth.uid()
      and public.portal_chat_mentor_assigned(auth.uid(),p_cohort))) then
    raise exception 'Select your assigned group' using errcode='42501';
  end if;
  if v_role='mentee' and not public.portal_chat_mentee_enrolled(auth.uid(),p_cohort)
    and not exists(select 1 from public.weekly_task_submissions s join public.lessons l on l.id=s.lesson_id
      where l.cohort_id=p_cohort and s.mentee_id=auth.uid()) then
    raise exception 'Cohort access denied' using errcode='42501';
  end if;
  select f.google_form_url into v_form from public.weekly_task_settings f where f.cohort_id=p_cohort;
  with eligible as (
    select l.id as lesson_id,m.mentee_id,public.portal_task_group(l.id,m.mentee_id) as group_id
    from public.lessons l join public.memberships m on m.cohort_id=l.cohort_id and m.status='active'
    where l.cohort_id=p_cohort and l.status='published' and nullif(trim(l.weekly_task),'') is not null
      and (v_role<>'mentee' or m.mentee_id=auth.uid())
      and public.portal_task_actor(m.mentee_id)='mentee'
      and (v_role<>'mentee' or l.group_id is null or exists(
        select 1 from public.mentor_group_memberships gm where gm.cohort_id=l.cohort_id
          and gm.group_id=l.group_id and gm.mentee_id=m.mentee_id))
  ), candidates as (
    select e.lesson_id,e.mentee_id,e.group_id from eligible e
    where (e.group_id is not null and (p_group is null or e.group_id=p_group))
      or (e.group_id is null and v_role='mentee')
    union
    select s.lesson_id,s.mentee_id,public.portal_task_group(s.lesson_id,s.mentee_id)
    from public.weekly_task_submissions s join public.lessons l on l.id=s.lesson_id
    where l.cohort_id=p_cohort and public.portal_task_can_view(auth.uid(),s.id)
      and (v_role='mentee' or p_group is null or public.portal_task_group(s.lesson_id,s.mentee_id)=p_group
        or (v_role='administrator' and l.group_id=p_group))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'lesson_id',l.id,'title',l.title,'week_number',l.week_number,'weekly_task',l.weekly_task,
    'mentee_id',p.id,'mentee_name',p.full_name,'group_name',coalesce(g.name,'Unassigned / historical'),
    'submission_id',case when public.portal_task_can_view(auth.uid(),s.id) then s.id end,
    'status',case when s.id is null or not public.portal_task_can_view(auth.uid(),s.id) then
      case when v_role='mentee' and c.group_id is null then 'awaiting_mentor' else 'not_submitted' end
      when v_role='mentor' and s.status='draft' then 'revising' else s.status end,
    'can_start',v_role='mentee' and c.group_id is not null and l.status='published'
      and nullif(trim(l.weekly_task),'') is not null and (s.id is null or s.status in ('draft','changes_requested')),
    'updated_at',case when public.portal_task_can_view(auth.uid(),s.id) then s.updated_at end
  ) order by l.week_number,l.title,p.full_name),'[]'::jsonb) into v_entries
  from candidates c join public.lessons l on l.id=c.lesson_id join public.profiles p on p.id=c.mentee_id
  left join public.mentor_groups g on g.id=c.group_id
  left join public.weekly_task_submissions s on s.lesson_id=c.lesson_id and s.mentee_id=c.mentee_id;
  return jsonb_build_object('entries',v_entries,'form_configured',v_form is not null,
    'form_url',case when v_role='administrator' then v_form end);
end;
$$;

-- A mentor can edit or delete their OWN content only while assigned to its
-- group. Administrators retain their existing all-cohort authority.
create function public.portal_learning_author_allowed(p_cohort uuid,p_group uuid,p_author uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.portal_task_actor(auth.uid())='administrator' or (
    public.portal_task_actor(auth.uid())='mentor' and p_author=auth.uid() and exists(
      select 1 from public.mentor_groups g where g.id=p_group and g.cohort_id=p_cohort
        and g.lead_mentor_id=auth.uid() and public.portal_chat_mentor_assigned(auth.uid(),p_cohort)
    )
  ),false);
$$;
revoke all on function public.portal_learning_author_allowed(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.portal_learning_author_allowed(uuid,uuid,uuid) to authenticated;

alter table public.lessons enable row level security;
alter table public.live_sessions enable row level security;
grant update on public.lessons,public.live_sessions to authenticated;
-- The permissive policy enables the intended edits. The restrictive policy
-- ensures no existing broader policy can let a different mentor edit them.
create policy portal_lesson_author_update on public.lessons for update to authenticated
  using(public.portal_learning_author_allowed(cohort_id,group_id,created_by))
  with check(public.portal_learning_author_allowed(cohort_id,group_id,created_by));
create policy portal_lesson_author_guard on public.lessons as restrictive for update to authenticated
  using(public.portal_learning_author_allowed(cohort_id,group_id,created_by))
  with check(public.portal_learning_author_allowed(cohort_id,group_id,created_by));
create policy portal_session_author_update on public.live_sessions for update to authenticated
  using(public.portal_learning_author_allowed(cohort_id,group_id,created_by))
  with check(public.portal_learning_author_allowed(cohort_id,group_id,created_by));
create policy portal_session_author_guard on public.live_sessions as restrictive for update to authenticated
  using(public.portal_learning_author_allowed(cohort_id,group_id,created_by))
  with check(public.portal_learning_author_allowed(cohort_id,group_id,created_by));

-- All portal deletions pass the dependency checks in the RPC. A row lock
-- coordinates with foreign-key inserts so linked work cannot be lost.
create policy portal_lesson_delete_guard on public.lessons as restrictive for delete to authenticated using(false);
create policy portal_session_delete_guard on public.live_sessions as restrictive for delete to authenticated using(false);
create function public.delete_portal_learning_item(p_kind text,p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare item record;
begin
  if p_kind='lesson' then
    select l.id,l.cohort_id,l.group_id,l.created_by into item from public.lessons l where l.id=p_id for update;
    if not found or not public.portal_learning_author_allowed(item.cohort_id,item.group_id,item.created_by) then
      raise exception 'Only the lesson author or administrator can delete this lesson' using errcode='42501';
    end if;
    if exists(select 1 from public.weekly_task_submissions s where s.lesson_id=p_id) then
      raise exception 'This lesson has weekly task submissions. Keep the lesson to preserve learner work.';
    end if;
    if exists(select 1 from public.learning_resources r where r.lesson_id=p_id) then
      raise exception 'This lesson has linked learning resources. Keep the lesson to preserve them.';
    end if;
    delete from public.lessons where id=p_id;
  elsif p_kind='session' then
    select s.id,s.cohort_id,s.group_id,s.created_by into item from public.live_sessions s where s.id=p_id for update;
    if not found or not public.portal_learning_author_allowed(item.cohort_id,item.group_id,item.created_by) then
      raise exception 'Only the session author or administrator can delete this session' using errcode='42501';
    end if;
    if exists(select 1 from public.recordings r where r.session_id=p_id) then
      raise exception 'This session has recordings. Keep the session to preserve them.';
    end if;
    delete from public.live_sessions where id=p_id;
  else raise exception 'Invalid learning item type'; end if;
  return true;
end;
$$;
revoke all on function public.delete_portal_learning_item(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.delete_portal_learning_item(text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
