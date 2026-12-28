-- Run after both new migrations. All temporary data and role changes roll back.
begin;
do $$
declare p record; v_admin uuid; v_lesson uuid; v_admin_lesson uuid;
  v_session uuid; v_admin_session uuid; v_submission uuid; v_sort integer; v_count integer;
begin
  select g.id as group_id,g.cohort_id,g.lead_mentor_id as mentor_id,gm.mentee_id into p
  from public.mentor_groups g join public.mentor_group_memberships gm on gm.group_id=g.id and gm.cohort_id=g.cohort_id
  where public.portal_task_actor(g.lead_mentor_id)='mentor' and public.portal_task_actor(gm.mentee_id)='mentee'
    and public.portal_chat_mentee_enrolled(gm.mentee_id,g.cohort_id)
    and public.portal_chat_mentor_assigned(g.lead_mentor_id,g.cohort_id) limit 1;
  if not found then raise exception 'Assign an active test mentee to an active mentor first'; end if;
  select id into v_admin from public.profiles where public.portal_task_actor(id)='administrator' limit 1;
  if v_admin is null then raise exception 'An active administrator is needed'; end if;
  select coalesce(max(sort_order)+1,1) into v_sort from public.lessons where cohort_id=p.cohort_id;
  insert into public.lessons(cohort_id,group_id,title,content,sort_order,status,published_at,created_by,updated_by,week_number,weekly_task)
    values(p.cohort_id,p.group_id,'Rollback author lesson','Test',v_sort,'published',now(),p.mentor_id,p.mentor_id,104,'Test map')
    returning id into v_lesson;
  insert into public.lessons(cohort_id,group_id,title,content,sort_order,status,published_at,created_by,updated_by,week_number,weekly_task)
    values(p.cohort_id,p.group_id,'Rollback admin lesson','Test',v_sort+1,'published',now(),v_admin,v_admin,104,'Test map')
    returning id into v_admin_lesson;
  insert into public.live_sessions(cohort_id,group_id,title,starts_at,ends_at,meeting_platform,meeting_url,status,created_by)
    values(p.cohort_id,p.group_id,'Rollback author session',now()+interval '100 days',now()+interval '100 days 1 hour','Google Meet','https://meet.google.com/rollback','scheduled',p.mentor_id)
    returning id into v_session;
  insert into public.live_sessions(cohort_id,group_id,title,starts_at,ends_at,meeting_platform,meeting_url,status,created_by)
    values(p.cohort_id,p.group_id,'Rollback admin session',now()+interval '101 days',now()+interval '101 days 1 hour','Google Meet','https://meet.google.com/rollback','scheduled',v_admin)
    returning id into v_admin_session;

  perform set_config('request.jwt.claim.sub',p.mentor_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p.mentor_id,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  update public.lessons set title='Updated rollback lesson' where id=v_lesson;
  get diagnostics v_count=row_count;
  if v_count<>1 then raise exception 'Mentor cannot edit own lesson'; end if;
  update public.live_sessions set title='Updated rollback session' where id=v_session;
  get diagnostics v_count=row_count;
  if v_count<>1 then raise exception 'Mentor cannot edit own live session'; end if;
  update public.lessons set title='Forbidden edit' where id=v_admin_lesson;
  get diagnostics v_count=row_count;
  if v_count<>0 then raise exception 'Mentor edited another author lesson'; end if;
  update public.live_sessions set title='Forbidden edit' where id=v_admin_session;
  get diagnostics v_count=row_count;
  if v_count<>0 then raise exception 'Mentor edited another author session'; end if;
  begin
    perform public.delete_portal_learning_item('lesson',v_admin_lesson);
    raise exception 'Mentor deleted another author lesson';
  exception when insufficient_privilege then null; end;
  begin
    perform public.delete_portal_learning_item('session',v_admin_session);
    raise exception 'Mentor deleted another author session';
  exception when insufficient_privilege then null; end;
  perform public.delete_portal_learning_item('session',v_session);
  execute 'reset role';
  if exists(select 1 from public.live_sessions where id=v_session) then raise exception 'Own session was not deleted'; end if;

  perform set_config('request.jwt.claim.sub',p.mentee_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p.mentee_id,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  if not exists(select 1 from jsonb_array_elements(public.list_weekly_task_workspace(p.cohort_id,p.group_id)->'entries') e
      where e->>'lesson_id'=v_lesson::text and (e->>'can_start')::boolean) then raise exception 'Published assigned task cannot be started'; end if;
  v_submission:=public.start_weekly_task(v_lesson);
  if not (public.get_weekly_task_detail(v_submission)->>'can_edit')::boolean then raise exception 'Submission draft is not editable'; end if;
  begin
    perform public.delete_portal_learning_item('lesson',v_lesson);
    raise exception 'Mentee deleted lesson';
  exception when insufficient_privilege then null; end;
  execute 'reset role';

  perform set_config('request.jwt.claim.sub',p.mentor_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p.mentor_id,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  begin
    perform public.delete_portal_learning_item('lesson',v_lesson);
    raise exception 'Lesson with learner work was deleted';
  exception when raise_exception then
    if sqlerrm not like 'This lesson has weekly task submissions%' then raise; end if;
  end;
  execute 'reset role';
  if not exists(select 1 from public.weekly_task_submissions where id=v_submission) then raise exception 'Learner work was lost'; end if;
  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  perform public.delete_portal_learning_item('lesson',v_admin_lesson);
  perform public.delete_portal_learning_item('session',v_admin_session);
  execute 'reset role';
  if exists(select 1 from public.lessons where id=v_admin_lesson) or exists(select 1 from public.live_sessions where id=v_admin_session) then
    raise exception 'Administrator cannot delete empty learning content';
  end if;
  raise notice 'Author permissions, submission entry and deletion protection passed. All test changes roll back.';
end;
$$;
rollback;
