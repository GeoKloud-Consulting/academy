-- Run after both new migrations. Uses temporary lessons and real role claims;
-- all records, changes to preferences and test reminder jobs are rolled back.
begin;
do $$
declare pair record; v_admin uuid; v_other uuid; v_week integer; v_sort integer;
  v_lesson1 uuid; v_lesson2 uuid; v_sub1 uuid; v_sub2 uuid; v_version uuid; v_session uuid;
  v_result jsonb; v_row jsonb; v_job uuid; v_token uuid;
begin
  select g.id as group_id,g.cohort_id,g.lead_mentor_id as mentor_id,gm.mentee_id into pair
  from public.mentor_groups g join public.mentor_group_memberships gm on gm.group_id=g.id and gm.cohort_id=g.cohort_id
  where public.portal_task_actor(g.lead_mentor_id)='mentor' and public.portal_task_actor(gm.mentee_id)='mentee'
    and public.portal_chat_mentee_enrolled(gm.mentee_id,g.cohort_id)
    and public.portal_chat_mentor_assigned(g.lead_mentor_id,g.cohort_id) limit 1;
  if not found then raise exception 'Assign an active test mentee to an active mentor first'; end if;
  select id into v_admin from public.profiles where public.portal_task_actor(id)='administrator' limit 1;
  if v_admin is null then raise exception 'Active administrator required'; end if;
  select id into v_other from public.profiles where public.portal_task_actor(id)='mentee' and id<>pair.mentee_id limit 1;
  select i into v_week from generate_series(1,104) i
    where not exists(select 1 from public.lessons l where l.cohort_id=pair.cohort_id and l.week_number=i)
    order by i desc limit 1;
  if v_week is null then raise exception 'No free temporary test week'; end if;
  select coalesce(max(sort_order)+1,1) into v_sort from public.lessons where cohort_id=pair.cohort_id;
  insert into public.lessons(cohort_id,group_id,title,content,sort_order,status,published_at,created_by,updated_by,week_number,weekly_task)
    values(pair.cohort_id,pair.group_id,'Rollback task 1','Test',v_sort,'published',now(),pair.mentor_id,pair.mentor_id,v_week,'Test map 1') returning id into v_lesson1;
  insert into public.lessons(cohort_id,group_id,title,content,sort_order,status,published_at,created_by,updated_by,week_number,weekly_task)
    values(pair.cohort_id,pair.group_id,'Rollback task 2','Test',v_sort+1,'published',now(),pair.mentor_id,pair.mentor_id,v_week,'Test map 2') returning id into v_lesson2;

  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  perform public.save_portal_week_deadline(pair.cohort_id,v_week,(now() at time zone 'Africa/Lagos')::date-2);
  perform public.save_portal_performance_settings(pair.cohort_id,1);
  perform public.save_portal_progress_review(pair.cohort_id,pair.mentee_id,'contacted','ROLLBACK private administrator note');
  perform public.save_portal_payback(pair.cohort_id,pair.mentee_id,null,null,'pending','ROLLBACK payback private note');
  if not exists(select 1 from jsonb_array_elements(public.get_portal_performance_overview()) x where x->>'id'=pair.cohort_id::text)
    then raise exception 'All-cohort administrator overview missing cohort'; end if;
  execute 'reset role';

  perform set_config('request.jwt.claim.sub',pair.mentee_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentee_id,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  v_result:=public.get_portal_performance(pair.cohort_id);
  if jsonb_array_length(v_result->'learners')<>1 then raise exception 'Mentee roster leaked another learner'; end if;
  v_row:=v_result->'learners'->0;
  if v_row->>'mentee_id'<>pair.mentee_id::text or v_row->>'review_notes' is not null or v_result::text like '%ROLLBACK payback private note%'
    then raise exception 'Administrative notes leaked'; end if;
  if not exists(select 1 from jsonb_array_elements(v_row->'weeks') w where (w->>'week_number')::int=v_week
      and w->>'attendance'='overdue' and (w->>'required')::int=2 and (w->>'approved')::int=0)
    then raise exception 'Unsubmitted required tasks not counted overdue'; end if;
  begin perform public.get_portal_performance_overview();raise exception 'Mentee opened administrator overview';exception when insufficient_privilege then null;end;
  begin perform public.save_portal_progress_review(pair.cohort_id,pair.mentee_id,'resolved','forged');raise exception 'Mentee changed review';exception when insufficient_privilege then null;end;
  begin perform public.save_portal_payback(pair.cohort_id,pair.mentee_id,null,null,'pending','forged');raise exception 'Mentee changed payback';exception when insufficient_privilege then null;end;
  if v_other is not null then
    begin perform public.save_portal_learning_feedback(pair.cohort_id,v_other,5,'forged','');raise exception 'Unassigned feedback allowed';exception when insufficient_privilege then null;end;
  end if;
  perform public.save_portal_learning_feedback(pair.cohort_id,pair.mentor_id,5,'ROLLBACK private learner feedback','Test only');
  v_sub1:=public.start_weekly_task(v_lesson1);
  v_version:=(public.get_weekly_task_detail(v_sub1)->'versions'->0->>'id')::uuid;
  perform public.save_weekly_task_draft(v_version,'Test map caption','','https://example.com/map1',true);
  v_sub2:=public.start_weekly_task(v_lesson2);
  v_version:=(public.get_weekly_task_detail(v_sub2)->'versions'->0->>'id')::uuid;
  perform public.save_weekly_task_draft(v_version,'Test map caption','','https://example.com/map2',true);
  v_row:=public.get_portal_performance(pair.cohort_id)->'learners'->0;
  if not exists(select 1 from jsonb_array_elements(v_row->'weeks') w where (w->>'week_number')::int=v_week
    and w->>'attendance'='awaiting_review' and (w->>'assessed')::boolean=false and (w->>'overdue')::boolean=false)
    then raise exception 'Pending reviews unfairly penalized the learner'; end if;
  execute 'reset role';

  perform set_config('request.jwt.claim.sub',pair.mentor_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentor_id,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  v_result:=public.get_portal_performance(pair.cohort_id);
  if v_result::text like '%ROLLBACK private learner feedback%' or v_result::text like '%ROLLBACK private administrator note%'
    or exists(select 1 from jsonb_array_elements(v_result->'learners') x where x->>'mentor_id' is distinct from pair.mentor_id::text)
    then raise exception 'Mentor scope or feedback privacy failed'; end if;
  perform public.review_weekly_task(v_sub1,1,'approved','');
  select w into v_row from jsonb_array_elements(public.get_portal_performance(pair.cohort_id)->'learners') l
    cross join lateral jsonb_array_elements(l->'weeks') w
    where l->>'mentee_id'=pair.mentee_id::text and (w->>'week_number')::int=v_week;
  if v_row->>'attendance' is distinct from 'awaiting_review' or (v_row->>'approved')::int is distinct from 1 then raise exception 'Partial approval incorrectly counted attendance'; end if;
  perform public.review_weekly_task(v_sub2,1,'approved','');
  select w into v_row from jsonb_array_elements(public.get_portal_performance(pair.cohort_id)->'learners') l
    cross join lateral jsonb_array_elements(l->'weeks') w
    where l->>'mentee_id'=pair.mentee_id::text and (w->>'week_number')::int=v_week;
  if v_row->>'attendance' is distinct from 'attended' or (v_row->>'approved')::int is distinct from 2 or (v_row->>'assessed')::boolean is distinct from true then raise exception 'Both approvals did not mark attendance'; end if;
  perform public.save_portal_learning_feedback(pair.cohort_id,pair.mentee_id,4,'ROLLBACK private mentor feedback','Test only');
  execute 'reset role';

  insert into public.live_sessions(cohort_id,group_id,title,starts_at,ends_at,meeting_platform,meeting_url,status,created_by)
    values(pair.cohort_id,pair.group_id,'Rollback conducted session',now()-interval '3 hours',now()-interval '2 hours','Google Meet','https://meet.google.com/rollback','scheduled',pair.mentor_id)
    returning id into v_session;
  execute 'set local role authenticated';
  update public.live_sessions set status='completed' where id=v_session;
  execute 'reset role';
  if not exists(select 1 from public.live_sessions where id=v_session and status='completed') then raise exception 'Mentor could not mark conducted session'; end if;

  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
  v_result:=public.get_portal_performance(pair.cohort_id);
  if v_result::text not like '%ROLLBACK private learner feedback%' or v_result::text not like '%ROLLBACK private mentor feedback%'
    or v_result::text not like '%ROLLBACK private administrator note%' then raise exception 'Administrator oversight missing'; end if;
  if has_table_privilege('authenticated','public.portal_learning_feedback','SELECT')
    or has_table_privilege('authenticated','public.portal_payback_commitments','INSERT')
    or has_function_privilege('authenticated','public.claim_portal_learning_reminders(integer)','EXECUTE')
    or has_function_privilege('anon','public.get_portal_performance(uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.claim_portal_learning_reminders(integer)','EXECUTE')
    then raise exception 'Feature access grants are incorrect'; end if;

  -- Confirm that disabled mode never claims deliveries.
  update public.portal_learning_reminder_config set mode='off';
  if exists(select 1 from public.claim_portal_learning_reminders(1)) then raise exception 'Disabled reminder worker claimed jobs'; end if;
  -- Test recipient eligibility, preference and claimed-delivery cancellation.
  -- No email provider is called, even when test mode is enabled here.
  if exists(select 1 from auth.users where id=pair.mentee_id and email_confirmed_at is not null and email is not null) then
    update public.portal_learning_reminder_config set mode='test',test_recipient_id=pair.mentee_id;
    perform set_config('request.jwt.claim.sub',pair.mentee_id::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentee_id,'role','authenticated')::text,true);
    perform public.set_portal_learning_reminders(true);
    if not public.portal_learning_reminder_allowed(pair.mentee_id) or public.portal_learning_reminder_allowed(pair.mentor_id) then raise exception 'Test recipient isolation failed'; end if;
    update public.cohorts set status='active' where id=pair.cohort_id;
    insert into public.live_sessions(cohort_id,group_id,title,starts_at,ends_at,meeting_platform,meeting_url,status,created_by)
      values(pair.cohort_id,pair.group_id,'Rollback upcoming session',now()+interval '2 hours',now()+interval '3 hours','Google Meet','https://meet.google.com/rollback','scheduled',pair.mentor_id);
    if not public.portal_learning_reminder_activity(pair.mentee_id) then raise exception 'Upcoming session did not qualify for reminder'; end if;
    delete from public.portal_learning_reminder_outbox where recipient_id=pair.mentee_id and reminder_day=(now() at time zone 'Africa/Lagos')::date;
    select job_id,token into v_job,v_token from public.claim_portal_learning_reminders(25);
    if v_job is null or not exists(select 1 from public.get_portal_learning_reminder_delivery(v_job,v_token)) then raise exception 'Eligible test reminder could not be claimed'; end if;
    if exists(select 1 from public.claim_portal_learning_reminders(25)) then raise exception 'Duplicate reminder claim or enqueue'; end if;
    perform public.set_portal_learning_reminders(false);
    if public.portal_learning_reminder_allowed(pair.mentee_id) then raise exception 'Reminder opt-out ignored'; end if;
    -- The current claimed reminder must not be delivered after the opt-out.
    if exists(select 1 from public.get_portal_learning_reminder_delivery(v_job,v_token)) then raise exception 'Opted-out recipient could still receive a reminder'; end if;
  end if;
  raise notice 'Attendance, cohort and role scopes, feedback, payback, session completion and reminder safeguards passed. All test changes roll back.';
end;
$$;
rollback;
