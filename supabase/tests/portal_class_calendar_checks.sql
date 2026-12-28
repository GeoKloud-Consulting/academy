-- Rollback-only integration checks. No HTTP calls, real emails or permanent
-- account/schedule changes. Needs an existing eligible assigned test pair.
begin;
do $$
declare pair record; v_user uuid; v_admin uuid; v_session uuid; v_general uuid; v_other_group uuid;
  v_other_session uuid; v_job uuid; v_token uuid; v_second_token uuid;
  v_delivery record; v_start timestamptz:=now()+interval '3 hours'; v_revision integer;
  v_sequence integer; v_other_recipient uuid;
begin
  select g.id as group_id,g.cohort_id,g.lead_mentor_id as mentor_id,gm.mentee_id
  into pair from public.mentor_groups g
  join public.mentor_group_memberships gm on gm.group_id=g.id and gm.cohort_id=g.cohort_id
  join public.cohorts c on c.id=g.cohort_id and c.status in ('active','upcoming')
  where public.portal_task_actor(g.lead_mentor_id)='mentor'
    and public.portal_task_actor(gm.mentee_id)='mentee'
    and public.portal_chat_mentor_assigned(g.lead_mentor_id,g.cohort_id)
    and public.portal_chat_mentee_enrolled(gm.mentee_id,g.cohort_id)
    and exists(select 1 from auth.users u where u.id in (g.lead_mentor_id,gm.mentee_id)
      and u.email_confirmed_at is not null and nullif(trim(u.email),'') is not null)
  limit 1;
  if not found then raise exception 'An active assigned mentor/mentee test pair with a confirmed email is required'; end if;
  select id into v_user from auth.users u
    where u.id in (pair.mentor_id,pair.mentee_id) and u.email_confirmed_at is not null and nullif(trim(u.email),'') is not null
    order by case when u.id=pair.mentee_id then 0 else 1 end limit 1;
  v_other_recipient:=case when v_user=pair.mentor_id then pair.mentee_id else pair.mentor_id end;
  select p.id into v_admin from public.profiles p where public.portal_task_actor(p.id)='administrator' limit 1;
  if v_admin is null then raise exception 'Administrator test account required'; end if;

  if has_table_privilege('authenticated','public.portal_class_calendar_outbox','SELECT')
    or has_table_privilege('anon','public.portal_class_calendar_events','SELECT')
    or has_function_privilege('authenticated','public.claim_portal_class_calendar(integer)','EXECUTE')
    or has_function_privilege('authenticated','public.portal_class_calendar_scope(uuid,uuid)','EXECUTE')
    or has_function_privilege('anon','public.get_portal_class_calendar_delivery(uuid,uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.get_portal_class_calendar_delivery(uuid,uuid)','EXECUTE')
    then raise exception 'Calendar access grants are incorrect'; end if;

  update public.portal_class_calendar_config set mode='off',test_recipient_id=null,test_session_id=null;
  insert into public.portal_learning_reminder_preferences(user_id,enabled) values(v_user,true)
    on conflict(user_id) do update set enabled=true;
  insert into public.live_sessions(cohort_id,group_id,title,starts_at,ends_at,meeting_platform,meeting_url,status,created_by)
    values(pair.cohort_id,pair.group_id,'ROLLBACK calendar class',v_start,v_start+interval '1 hour',
      'Google Meet','https://meet.google.com/private-rollback','scheduled',pair.mentor_id) returning id into v_session;
  if not public.portal_class_calendar_scope(v_session,pair.mentor_id)
    or not public.portal_class_calendar_scope(v_session,pair.mentee_id)
    or public.portal_class_calendar_scope(v_session,v_admin) then raise exception 'Group recipient scope is incorrect'; end if;
  if exists(select 1 from public.claim_portal_class_calendar(20)) then raise exception 'Off mode claimed work'; end if;
  insert into public.live_sessions(cohort_id,group_id,title,starts_at,ends_at,meeting_platform,meeting_url,status,created_by)
    values(pair.cohort_id,null,'ROLLBACK general class',v_start+interval '2 hours',v_start+interval '3 hours',
      'Google Meet','https://meet.google.com/private-rollback','scheduled',v_admin) returning id into v_general;
  if not public.portal_class_calendar_scope(v_general,pair.mentor_id)
    or not public.portal_class_calendar_scope(v_general,pair.mentee_id) then raise exception 'General cohort recipient scope is incorrect'; end if;
  select g.id into v_other_group from public.mentor_groups g where g.cohort_id=pair.cohort_id and g.id<>pair.group_id limit 1;
  if v_other_group is not null then
    insert into public.live_sessions(cohort_id,group_id,title,starts_at,ends_at,meeting_platform,meeting_url,status,created_by)
      values(pair.cohort_id,v_other_group,'ROLLBACK unrelated class',v_start,v_start+interval '1 hour',
        'Google Meet','https://meet.google.com/private-rollback','scheduled',v_admin) returning id into v_other_session;
    if public.portal_class_calendar_scope(v_other_session,pair.mentee_id) then raise exception 'Unrelated group leaked to mentee'; end if;
    if not exists(select 1 from public.mentor_groups g where g.id=v_other_group and g.lead_mentor_id=pair.mentor_id)
      and public.portal_class_calendar_scope(v_other_session,pair.mentor_id) then raise exception 'Unrelated group leaked to mentor'; end if;
  end if;
  update public.portal_class_calendar_config set mode='test',test_recipient_id=v_user,test_session_id=v_session;
  if not public.portal_class_calendar_recipient_allowed(v_session,v_user)
    or public.portal_class_calendar_recipient_allowed(v_session,v_other_recipient)
    or public.portal_class_calendar_recipient_allowed(v_general,v_user) then raise exception 'Test mode escaped selected class or recipient'; end if;

  select job_id,token into v_job,v_token from public.claim_portal_class_calendar(20);
  if v_job is null or not exists(select 1 from public.portal_class_calendar_outbox o where o.id=v_job and o.recipient_id=v_user and o.session_id=v_session) then
    raise exception 'Expected one isolated invite'; end if;
  if exists(select 1 from public.claim_portal_class_calendar(20)) then raise exception 'Duplicate or unrelated calendar claim'; end if;
  if exists(select 1 from public.get_portal_class_calendar_delivery(v_job,gen_random_uuid())) then raise exception 'Invalid claim token returned delivery'; end if;
  select * into v_delivery from public.get_portal_class_calendar_delivery(v_job,v_token);
  if not found or v_delivery.action<>'request' or v_delivery.sequence<>0 or v_delivery.starts_at<>v_start then
    raise exception 'New class invitation incorrect'; end if;
  if to_jsonb(v_delivery)::text like '%private-rollback%' then raise exception 'Meeting URL leaked into calendar data'; end if;
  if not public.finish_portal_class_calendar(v_job,v_token,'sent') then raise exception 'Could not finish initial invitation'; end if;
  if exists(select 1 from public.claim_portal_class_calendar(20)) then raise exception 'Sent invite was duplicated'; end if;

  select revision into v_revision from public.portal_class_calendar_events where session_id=v_session;
  update public.live_sessions set title=title where id=v_session;
  if (select revision from public.portal_class_calendar_events where session_id=v_session)<>v_revision then raise exception 'No-op edit created new revision'; end if;
  update public.live_sessions set starts_at=v_start+interval '4 hours',ends_at=v_start+interval '5 hours' where id=v_session;
  select job_id,token into v_job,v_token from public.claim_portal_class_calendar(20);
  if v_job is null then raise exception 'Reschedule did not queue update'; end if;
  -- Supersede the claimed update before delivery; old data must not leave DB.
  update public.live_sessions set starts_at=v_start+interval '5 hours',ends_at=v_start+interval '6 hours' where id=v_session;
  if exists(select 1 from public.get_portal_class_calendar_delivery(v_job,v_token)) then raise exception 'Stale calendar version could still be delivered'; end if;
  perform public.finish_portal_class_calendar(v_job,v_token,'skipped');
  select job_id,token into v_job,v_second_token from public.claim_portal_class_calendar(20);
  if v_job is null then raise exception 'Latest reschedule was not claimed'; end if;
  select * into v_delivery from public.get_portal_class_calendar_delivery(v_job,v_second_token);
  if not found or v_delivery.action<>'request' or v_delivery.sequence<1 or v_delivery.starts_at<>v_start+interval '5 hours' then
    raise exception 'Rescheduled invitation incorrect'; end if;
  v_sequence:=v_delivery.sequence;
  perform public.finish_portal_class_calendar(v_job,v_second_token,'sent');

  -- Deletion produces cancellation using only the previous slot, not any
  -- new information. UID is the unchanged session UUID, sequence increases.
  delete from public.live_sessions where id=v_session;
  select job_id,token into v_job,v_token from public.claim_portal_class_calendar(20);
  if v_job is null then raise exception 'Deletion did not queue calendar cancellation'; end if;
  select * into v_delivery from public.get_portal_class_calendar_delivery(v_job,v_token);
  if not found or v_delivery.action<>'cancel' or v_delivery.session_id<>v_session
    or v_delivery.sequence<=v_sequence or v_delivery.title<>'GeoKloud Academy class'
    or v_delivery.starts_at<>v_start+interval '5 hours' then raise exception 'Calendar cancellation mismatch'; end if;
  perform public.finish_portal_class_calendar(v_job,v_token,'sent');
  if exists(select 1 from public.claim_portal_class_calendar(20)) then raise exception 'Cancellation was duplicated'; end if;

  update public.portal_class_calendar_config set test_session_id=v_general;
  select job_id,token into v_job,v_token from public.claim_portal_class_calendar(20);
  if v_job is null then raise exception 'General cohort invite not queued'; end if;
  update public.portal_learning_reminder_preferences set enabled=false where user_id=v_user;
  if exists(select 1 from public.get_portal_class_calendar_delivery(v_job,v_token)) then raise exception 'Opted out account could still receive calendar email'; end if;
  perform public.finish_portal_class_calendar(v_job,v_token,'skipped');
  raise notice 'Calendar off/test isolation, role/group scope, revision, stale jobs, cancellation, opt-out and grants verified.';
end;
$$;
rollback;
