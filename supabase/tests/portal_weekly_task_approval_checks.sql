-- Rollback-only integration check. Uses an eligible existing mentor/mentee
-- pair and a temporary lesson. No real uploads, messages or external forms.
begin;
do $$
declare
  pair record;
  v_admin uuid; v_other uuid; v_lesson uuid; v_submission uuid; v_version uuid; v_next uuid;
  v_file jsonb; v_detail jsonb; v_failed boolean;
  v_form text:='https://docs.google.com/forms/d/e/ROLLBACK_TEST/viewform';
begin
  if has_table_privilege('authenticated','public.weekly_task_submissions','SELECT')
    or has_table_privilege('anon','public.weekly_task_versions','SELECT')
    or has_table_privilege('authenticated','public.weekly_task_files','UPDATE')
    or has_function_privilege('anon','public.get_weekly_task_detail(uuid)','EXECUTE')
    or not has_function_privilege('authenticated','public.review_weekly_task(uuid,integer,text,text)','EXECUTE')
    or not has_column_privilege('service_role','public.weekly_task_submissions','mentee_id','SELECT')
    then raise exception 'Task access grants are incorrect'; end if;
  if not exists(select 1 from storage.buckets where id='weekly-task-submissions' and public=false and file_size_limit=10485760) then
    raise exception 'Private task storage bucket is missing or misconfigured'; end if;
  if (select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'weekly_task_%')<>8
    then raise exception 'Storage access policies are missing'; end if;
  select g.id as group_id,g.cohort_id,g.lead_mentor_id as mentor_id,gm.mentee_id
    into pair from public.mentor_groups g join public.mentor_group_memberships gm on gm.group_id=g.id and gm.cohort_id=g.cohort_id
    where public.portal_task_actor(g.lead_mentor_id)='mentor' and public.portal_task_actor(gm.mentee_id)='mentee'
      and public.portal_chat_mentee_enrolled(gm.mentee_id,g.cohort_id)
      and public.portal_chat_mentor_assigned(g.lead_mentor_id,g.cohort_id)
    limit 1;
  if not found then raise exception 'No active mentor with assigned active mentee; assign a test mentee before running this check'; end if;
  select id into v_admin from public.profiles where public.portal_task_actor(id)='administrator' limit 1;
  if v_admin is null then raise exception 'No active administrator available for test'; end if;
  select id into v_other from public.profiles where id not in (pair.mentor_id,pair.mentee_id,v_admin)
    and public.portal_task_actor(id) in ('mentee','mentor') limit 1;
  insert into public.lessons(cohort_id,group_id,title,content,sort_order,status,published_at,created_by,updated_by,week_number,weekly_task)
    values(pair.cohort_id,pair.group_id,'Rollback task approval test','Test only',
      coalesce((select max(l.sort_order)+1 from public.lessons l where l.cohort_id=pair.cohort_id),1),
      'published',now(),pair.mentor_id,pair.mentor_id,104,'Create a test map')
    returning id into v_lesson;

  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
  perform public.set_weekly_task_form(pair.cohort_id,v_form);
  if public.portal_task_form_ok('https://docs.google.com.evil.test/forms/d/e/test/viewform')
    or public.portal_task_linkedin_ok('https://linkedin.com.evil.test/posts/x')
    or public.portal_task_url_ok('javascript:alert(1)') then raise exception 'Unsafe URLs were accepted'; end if;

  perform set_config('request.jwt.claim.sub',pair.mentee_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentee_id,'role','authenticated')::text,true);
  if not exists(select 1 from jsonb_array_elements(public.list_weekly_task_workspace(pair.cohort_id,pair.group_id)->'entries') item
    where item->>'lesson_id'=v_lesson::text and item->>'status'='not_submitted') then raise exception 'Assigned task not visible to mentee'; end if;
  v_submission:=public.start_weekly_task(v_lesson);
  v_detail:=public.get_weekly_task_detail(v_submission);
  v_version:=(v_detail->'versions'->0->>'id')::uuid;
  if v_detail->>'status'<>'draft' or v_detail->>'form_url' is not null then raise exception 'Draft or approval gate is incorrect'; end if;
  v_file:=public.reserve_weekly_task_file(v_version,'test-map.png','image/png',1024);
  if not public.portal_task_storage_allowed(v_file->>'storage_path','insert')
    or not public.portal_task_storage_allowed(v_file->>'storage_path','read')
    or public.portal_task_storage_allowed('another/path','insert') then raise exception 'File reservation policy failed'; end if;

  -- A mentor can see the assigned task but not the draft submission or file.
  perform set_config('request.jwt.claim.sub',pair.mentor_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentor_id,'role','authenticated')::text,true);
  if public.portal_task_can_view(auth.uid(),v_submission)
    or public.portal_task_storage_allowed(v_file->>'storage_path','read')
    or public.portal_task_storage_allowed(v_file->>'storage_path','insert') then raise exception 'Unsubmitted draft leaked to mentor'; end if;
  v_failed:=false;
  begin perform public.set_weekly_task_form(pair.cohort_id,v_form);exception when insufficient_privilege then v_failed:=true;end;
  if not v_failed then raise exception 'Mentor was allowed to change cohort form'; end if;

  perform set_config('request.jwt.claim.sub',pair.mentee_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentee_id,'role','authenticated')::text,true);
  v_failed:=false;
  begin perform public.save_weekly_task_draft(v_version,'My draft caption','','https://example.com/test-work',true);
    exception when raise_exception then v_failed:=true; end;
  if not v_failed then raise exception 'Incomplete upload allowed submission'; end if;
  perform public.discard_weekly_task_file((v_file->>'id')::uuid);
  perform public.save_weekly_task_draft(v_version,'My draft caption','Test notes','https://example.com/test-work',true);
  if public.portal_task_can_edit(auth.uid(),v_version) then raise exception 'Submitted revision is editable'; end if;
  v_failed:=false;
  begin perform public.review_weekly_task(v_submission,1,'approved',''); exception when insufficient_privilege then v_failed:=true; end;
  if not v_failed then raise exception 'Mentee can approve own task'; end if;
  v_failed:=false;
  begin perform public.complete_weekly_task(v_submission,1,'https://www.linkedin.com/posts/rollback-test',true);exception when raise_exception then v_failed:=true;end;
  if not v_failed then raise exception 'Mentee can complete before mentor approval'; end if;
  if public.get_weekly_task_detail(v_submission)->>'form_url' is not null then raise exception 'Google form unlocked too early'; end if;

  if v_other is not null then
    perform set_config('request.jwt.claim.sub',v_other::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',v_other,'role','authenticated')::text,true);
    if public.portal_task_can_view(auth.uid(),v_submission) or public.portal_task_can_review(auth.uid(),v_submission) then
      raise exception 'Unrelated account can access another learner submission'; end if;
  end if;

  perform set_config('request.jwt.claim.sub',pair.mentor_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentor_id,'role','authenticated')::text,true);
  if not (public.get_weekly_task_detail(v_submission)->>'can_review')::boolean then raise exception 'Assigned mentor cannot review submission'; end if;
  perform public.review_weekly_task(v_submission,1,'changes_requested','Add legend and scale.');
  perform set_config('request.jwt.claim.sub',pair.mentee_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentee_id,'role','authenticated')::text,true);
  if public.start_weekly_task(v_lesson)<>v_submission then raise exception 'Revision created another submission'; end if;
  v_detail:=public.get_weekly_task_detail(v_submission);
  v_next:=(v_detail->'versions'->0->>'id')::uuid;
  if (v_detail->>'current_version')::integer<>2 or jsonb_array_length(v_detail->'versions')<>2
    or v_detail->'versions'->1->>'feedback'<>'Add legend and scale.' then raise exception 'Revision history or feedback lost'; end if;
  perform public.save_weekly_task_draft(v_next,'Revised caption','','https://example.com/revised-map',true);

  perform set_config('request.jwt.claim.sub',pair.mentor_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentor_id,'role','authenticated')::text,true);
  v_failed:=false;
  begin perform public.review_weekly_task(v_submission,1,'approved','');exception when raise_exception then v_failed:=true;end;
  if not v_failed then raise exception 'A stale review was accepted'; end if;
  perform public.review_weekly_task(v_submission,2,'approved','Ready to publish.');
  perform set_config('request.jwt.claim.sub',pair.mentee_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentee_id,'role','authenticated')::text,true);
  v_detail:=public.get_weekly_task_detail(v_submission);
  if v_detail->>'status'<>'approved' or v_detail->>'form_url' is distinct from v_form then raise exception 'Approved submission does not unlock form'; end if;
  perform public.complete_weekly_task(v_submission,2,'https://www.linkedin.com/posts/rollback-test',true);
  if public.get_weekly_task_detail(v_submission)->>'status'<>'completed' then raise exception 'Final submission was not recorded'; end if;
  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
  if not exists(select 1 from jsonb_array_elements(public.list_weekly_task_workspace(pair.cohort_id,null)->'entries') item
    where item->>'submission_id'=v_submission::text and item->>'status'='completed') then raise exception 'Admin oversight missing'; end if;
  if public.portal_task_can_review(auth.uid(),v_submission) then raise exception 'Administrative oversight is not mentor approval'; end if;
  raise notice 'Weekly task checks passed. All test records will be rolled back.';
end;
$$;
rollback;
