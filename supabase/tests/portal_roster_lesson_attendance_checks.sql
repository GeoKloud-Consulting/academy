-- Non-destructive verification using existing assigned test accounts and
-- temporary lesson rows inside a rolled-back transaction. No email is sent.
begin;
do $$
declare
  pair record; v_admin uuid; v_name text; v_week integer; v_sort integer;
  v_first uuid; v_second uuid; v_draft uuid; v_no_task uuid; v_other_lesson uuid; v_other_group uuid;
  v_before integer; v_attended integer; v_row jsonb; v_overview jsonb;
begin
  select g.id as group_id,g.cohort_id,g.lead_mentor_id as mentor_id,gm.mentee_id
  into pair
  from public.mentor_groups g
  join public.mentor_group_memberships gm on gm.group_id=g.id and gm.cohort_id=g.cohort_id
  where public.portal_task_actor(g.lead_mentor_id)='mentor'
    and public.portal_task_actor(gm.mentee_id)='mentee'
    and public.portal_chat_mentee_enrolled(gm.mentee_id,g.cohort_id)
    and public.portal_chat_mentor_assigned(g.lead_mentor_id,g.cohort_id)
  limit 1;
  if not found then raise exception 'Assign an active test mentee to an active mentor first'; end if;
  select id into v_admin from public.profiles where public.portal_task_actor(id)='administrator' limit 1;
  if v_admin is null then raise exception 'An active administrator is required'; end if;
  select full_name into v_name from public.profiles where id=pair.mentee_id;
  select coalesce(max(sort_order),0)+1 into v_sort from public.lessons where cohort_id=pair.cohort_id;
  select i into v_week from generate_series(1,104) i
    where not exists(select 1 from public.lessons l where l.cohort_id=pair.cohort_id and l.week_number=i)
    order by i desc limit 1;
  if v_week is null then raise exception 'No unused test week'; end if;
  select id into v_other_group from public.mentor_groups
    where cohort_id=pair.cohort_id and id<>pair.group_id limit 1;

  -- Roster is available to the assigned mentor without granting profile access.
  perform set_config('request.jwt.claim.sub',pair.mentor_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentor_id,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  if not exists(select 1 from public.list_portal_mentor_mentees() r
    where r.group_id=pair.group_id and r.mentee_id=pair.mentee_id and r.full_name is not distinct from v_name)
    then raise exception 'Assigned mentee name is missing'; end if;
  execute 'reset role';
  if exists(select 1 from public.list_portal_mentor_mentees() r
    where not exists(select 1 from public.mentor_groups g
      join public.mentor_group_memberships gm on gm.group_id=g.id and gm.cohort_id=g.cohort_id
      where g.id=r.group_id and gm.mentee_id=r.mentee_id and g.lead_mentor_id=pair.mentor_id))
    then raise exception 'Mentor roster exposed an unassigned member'; end if;

  perform set_config('request.jwt.claim.sub',pair.mentee_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pair.mentee_id,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  if exists(select 1 from public.list_portal_mentor_mentees())
    then raise exception 'A mentee can read the mentor roster'; end if;
  v_row:=public.get_portal_performance(pair.cohort_id)->'learners'->0;
  v_before:=(v_row->>'published_lessons')::integer;
  v_attended:=(v_row->>'attended_lessons')::integer;
  if v_before is null or v_attended is null then raise exception 'Lesson totals missing'; end if;
  execute 'reset role';

  insert into public.lessons(cohort_id,group_id,title,content,sort_order,status,published_at,created_by,updated_by,week_number,weekly_task)
    values(pair.cohort_id,pair.group_id,'ROLLBACK attendance lesson 1','Test',v_sort,'published',now(),pair.mentor_id,pair.mentor_id,v_week,'Test map 1') returning id into v_first;
  execute 'set local role authenticated';
  v_row:=public.get_portal_performance(pair.cohort_id)->'learners'->0;
  if (v_row->>'published_lessons')::int is distinct from v_before+1 then raise exception 'First publication did not add one lesson'; end if;
  execute 'reset role';

  insert into public.lessons(cohort_id,group_id,title,content,sort_order,status,published_at,created_by,updated_by,week_number,weekly_task)
    values(pair.cohort_id,pair.group_id,'ROLLBACK attendance lesson 2','Test',v_sort+1,'published',now(),pair.mentor_id,pair.mentor_id,v_week,'Test map 2') returning id into v_second;
  insert into public.lessons(cohort_id,group_id,title,content,sort_order,status,created_by,updated_by,week_number,weekly_task)
    values(pair.cohort_id,pair.group_id,'ROLLBACK draft','Test',v_sort+2,'draft',pair.mentor_id,pair.mentor_id,v_week,'Draft task') returning id into v_draft;
  insert into public.lessons(cohort_id,group_id,title,content,sort_order,status,published_at,created_by,updated_by,week_number,weekly_task)
    values(pair.cohort_id,pair.group_id,'ROLLBACK published no task','Test',v_sort+3,'published',now(),pair.mentor_id,pair.mentor_id,v_week,null) returning id into v_no_task;
  if v_other_group is not null then
    insert into public.lessons(cohort_id,group_id,title,content,sort_order,status,published_at,created_by,updated_by,week_number,weekly_task)
      values(pair.cohort_id,v_other_group,'ROLLBACK unrelated group','Test',v_sort+4,'published',now(),v_admin,v_admin,v_week,'Other task') returning id into v_other_lesson;
  end if;
  execute 'set local role authenticated';
  v_row:=public.get_portal_performance(pair.cohort_id)->'learners'->0;
  if (v_row->>'published_lessons')::int is distinct from v_before+3
    or (v_row->>'attended_lessons')::int is distinct from v_attended
    or jsonb_array_length(v_row->'lessons') is distinct from v_before+3
    then raise exception 'Same-week lessons or draft/other-group exclusion failed'; end if;
  if not exists(select 1 from jsonb_array_elements(v_row->'lessons') l
    where l->>'lesson_id'=v_no_task::text and l->>'attendance'='awaiting_task' and (l->>'overdue')::boolean=false)
    then raise exception 'Taskless published lesson is not counted correctly'; end if;
  execute 'reset role';

  insert into public.weekly_task_submissions(lesson_id,mentee_id,status) values(v_first,pair.mentee_id,'approved');
  execute 'set local role authenticated';
  v_row:=public.get_portal_performance(pair.cohort_id)->'learners'->0;
  if (v_row->>'attended_lessons')::int is distinct from v_attended+1
    or (v_row->>'published_lessons')::int is distinct from v_before+3
    then raise exception 'One approval must add one attended class even with another lesson in the same week'; end if;
  execute 'reset role';

  delete from public.lessons where id=v_second;
  update public.lessons set status='draft' where id=v_first;
  execute 'set local role authenticated';
  v_row:=public.get_portal_performance(pair.cohort_id)->'learners'->0;
  if (v_row->>'published_lessons')::int is distinct from v_before+1
    or (v_row->>'attended_lessons')::int is distinct from v_attended
    then raise exception 'Deletion and unpublication did not reduce current attendance totals'; end if;
  execute 'reset role';
  if not exists(select 1 from public.weekly_task_submissions where lesson_id=v_first and status='approved')
    then raise exception 'Unpublication destroyed the approval history'; end if;

  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  select c into v_overview from jsonb_array_elements(public.get_portal_performance_overview()) c where c->>'id'=pair.cohort_id::text;
  if not (v_overview ? 'published_lessons') or not (v_overview ? 'attended_lessons')
    then raise exception 'Administrator overview is missing lesson attendance totals'; end if;
  execute 'reset role';
  if has_function_privilege('anon','public.list_portal_mentor_mentees()','EXECUTE')
    or has_function_privilege('authenticated','public.portal_perf_lesson_rows(uuid,uuid)','EXECUTE')
    then raise exception 'Roster or internal lesson access grants incorrect'; end if;
  raise notice 'Mentor roster, lesson counts, approval, deletion, draft, group scope and admin overview checks passed.';
end;
$$;
rollback;
