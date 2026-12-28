-- Mentor roster and published-lesson attendance.
-- No profile RLS widening, no counters, and no changes to task approval records.
begin;

create or replace function public.list_portal_mentor_mentees()
returns table(group_id uuid,mentee_id uuid,full_name text)
language sql stable security definer set search_path='' as $$
  select g.id, gm.mentee_id, p.full_name::text
  from public.mentor_groups g
  join public.mentor_group_memberships gm on gm.group_id=g.id and gm.cohort_id=g.cohort_id
  join public.profiles p on p.id=gm.mentee_id and p.role='mentee'
  where public.portal_task_actor(auth.uid())='mentor'
    and g.lead_mentor_id=auth.uid()
  order by p.full_name nulls last,gm.mentee_id,g.id;
$$;
revoke all on function public.list_portal_mentor_mentees() from public,anon,authenticated,service_role;
grant execute on function public.list_portal_mentor_mentees() to authenticated;

-- One attendance row per currently published lesson assigned to the learner.
-- Numbered weeks still define deadlines and the disengagement threshold.
-- A lesson without a task counts in the published total but is not overdue.
create or replace function public.portal_perf_lesson_rows(p_actor uuid,p_cohort uuid)
returns table(mentee_id uuid,lesson_id uuid,lesson_title text,week_number integer,
  published_at timestamptz,has_task boolean,approved boolean,awaiting_review boolean,
  due_at timestamptz,attendance text,overdue boolean,assessed boolean)
language sql stable security definer set search_path='' as $$
  with lesson_scope as (
    select r.mentee_id,l.id,l.title::text as title,l.week_number::integer as week_number,
      coalesce(l.published_at,l.created_at) as published_at,
      nullif(trim(l.weekly_task),'') is not null as has_task,
      coalesce(s.status,'not_submitted') as state,
      (r.mentor_available and r.enrolment_status='active' and r.account_status='active') as actionable,
      public.portal_perf_due(p_cohort,l.week_number::integer) as due_at
    from public.portal_perf_roster(p_actor,p_cohort) r
    join public.lessons l on l.cohort_id=p_cohort and l.status='published'
      and (l.group_id is null or l.group_id=r.group_id)
    left join public.weekly_task_submissions s on s.lesson_id=l.id and s.mentee_id=r.mentee_id
  ), evaluated as (
    select a.*, a.state in ('approved','completed') as approved,
      a.has_task and a.state='submitted' as awaiting_review,
      coalesce(a.has_task and a.actionable and a.state not in ('approved','completed','submitted')
        and a.due_at<=now(),false) as overdue
    from lesson_scope a
  )
  select a.mentee_id,a.id,a.title,a.week_number,a.published_at,a.has_task,a.approved,a.awaiting_review,a.due_at,
    case when a.approved then 'attended'
      when not a.has_task then 'awaiting_task'
      when not a.actionable then 'assignment_or_account_pending'
      when a.awaiting_review then 'awaiting_review'
      when a.overdue then 'overdue'
      else 'pending' end,
    a.overdue,(a.approved or a.overdue)
  from evaluated a;
$$;
-- Internal helper: the actor parameter cannot be supplied via a client RPC.
revoke all on function public.portal_perf_lesson_rows(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.get_portal_performance_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if public.portal_task_actor(auth.uid()) is distinct from 'administrator' then raise exception 'Administrator required' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'status',c.status,
    'active_mentees',coalesce(roster.total,0),'attended_weeks',coalesce(weekly.attended,0),
    'assessed_weeks',coalesce(weekly.assessed,0),'attendance_percent',
      case when weekly.assessed>0 then round(100.0*weekly.attended/weekly.assessed,1) end,
    'pending_reviews',coalesce(weekly.pending,0),'at_risk',coalesce(weekly.risk,0),
    'published_lessons',coalesce(lesson_totals.published,0),
    'attended_lessons',coalesce(lesson_totals.attended,0),
    'assessed_lessons',coalesce(lesson_totals.assessed,0),
    'lesson_attendance_percent',case when lesson_totals.published>0
      then round(100.0*lesson_totals.attended/lesson_totals.published,1) end
  ) order by case c.status when 'active' then 0 when 'upcoming' then 1 else 2 end,c.name),'[]'::jsonb) into result
  from public.cohorts c
  left join public.portal_performance_settings cfg on cfg.cohort_id=c.id
  left join lateral (
    select count(*) as total from public.portal_perf_roster(auth.uid(),c.id) r where r.enrolment_status='active' and r.account_status='active'
  ) roster on true
  left join lateral (
    select sum(w.attended) as attended,sum(w.assessed) as assessed,sum(w.pending) as pending,
      count(*) filter(where w.overdue>=coalesce(cfg.risk_weeks,2)) as risk
    from (
      select a.mentee_id,count(*) filter(where a.attendance='attended') as attended,
        count(*) filter(where a.assessed) as assessed,sum(a.awaiting_review) as pending,count(*) filter(where a.overdue) as overdue
      from public.portal_perf_weeks(auth.uid(),c.id) a join public.portal_perf_roster(auth.uid(),c.id) r on r.mentee_id=a.mentee_id
      where r.enrolment_status='active' and r.account_status='active' group by a.mentee_id
    ) w
  ) weekly on true
  left join lateral (
    select count(*) as published,count(*) filter(where l.approved) as attended,
      count(*) filter(where l.assessed) as assessed
    from public.portal_perf_lesson_rows(auth.uid(),c.id) l
    join public.portal_perf_roster(auth.uid(),c.id) r on r.mentee_id=l.mentee_id
    where r.enrolment_status='active' and r.account_status='active'
  ) lesson_totals on true;
  return result;
end;
$$;
create or replace function public.get_portal_performance(p_cohort uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_role text:=public.portal_task_actor(v_actor);
  v_cohort jsonb; v_learners jsonb; v_mentors jsonb:='[]'; v_feedback jsonb; v_payback jsonb;
  v_targets jsonb:='[]'; v_assignments jsonb:='[]'; v_sessions jsonb; v_deadlines jsonb;
  v_risk integer; v_enabled boolean;
begin
  if not public.portal_perf_cohort_allowed(v_actor,p_cohort) then raise exception 'Cohort access denied' using errcode='42501'; end if;
  select jsonb_build_object('id',c.id,'name',c.name,'start_date',c.start_date,'end_date',c.end_date,'status',c.status) into v_cohort from public.cohorts c where c.id=p_cohort;
  select coalesce((select risk_weeks from public.portal_performance_settings where cohort_id=p_cohort),2) into v_risk;
  select coalesce((select enabled from public.portal_learning_reminder_preferences where user_id=v_actor),true) into v_enabled;
  with roster as (select * from public.portal_perf_roster(v_actor,p_cohort)),
    weeks as (select * from public.portal_perf_weeks(v_actor,p_cohort)),
    summaries as (
      select w.mentee_id,count(*)::integer as published_weeks,
        count(*) filter(where attendance='attended')::integer as attended_weeks,
        count(*) filter(where assessed)::integer as assessed_weeks,
        count(*) filter(where overdue)::integer as overdue_weeks,
        count(*) filter(where awaiting_review>0)::integer as review_weeks,
        sum(required)::integer as required_tasks,sum(approved)::integer as approved_tasks,
        sum(awaiting_review)::integer as pending_reviews,sum(needs_action)::integer as actionable_tasks,
        jsonb_agg(to_jsonb(w)-'mentee_id' order by week_number) as weeks
      from weeks w group by w.mentee_id
    ), lesson_summaries as (
      select l.mentee_id,count(*)::integer as published_lessons,
        count(*) filter(where l.approved)::integer as attended_lessons,
        count(*) filter(where l.assessed)::integer as assessed_lessons,
        count(*) filter(where l.overdue)::integer as overdue_lessons,
        count(*) filter(where l.awaiting_review)::integer as pending_lesson_reviews,
        jsonb_agg(to_jsonb(l)-'mentee_id' order by l.published_at nulls last,l.week_number,l.lesson_id) as lessons
      from public.portal_perf_lesson_rows(v_actor,p_cohort) l group by l.mentee_id
    )
  select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object(
    'published_weeks',coalesce(s.published_weeks,0),'attended_weeks',coalesce(s.attended_weeks,0),
    'assessed_weeks',coalesce(s.assessed_weeks,0),'overdue_weeks',coalesce(s.overdue_weeks,0),
    'review_weeks',coalesce(s.review_weeks,0),'required_tasks',coalesce(s.required_tasks,0),
    'approved_tasks',coalesce(s.approved_tasks,0),'pending_reviews',coalesce(s.pending_reviews,0),
    'actionable_tasks',coalesce(s.actionable_tasks,0),
    'attendance_percent',case when s.assessed_weeks>0 then round(100.0*s.attended_weeks/s.assessed_weeks,1) end,
    'at_risk',coalesce(s.overdue_weeks>=v_risk,false),
    'weeks',coalesce(s.weeks,'[]'::jsonb),
    'published_lessons',coalesce(ls.published_lessons,0),
    'attended_lessons',coalesce(ls.attended_lessons,0),
    'assessed_lessons',coalesce(ls.assessed_lessons,0),
    'overdue_lessons',coalesce(ls.overdue_lessons,0),
    'pending_lesson_reviews',coalesce(ls.pending_lesson_reviews,0),
    'lesson_attendance_percent',case when ls.published_lessons>0
      then round(100.0*ls.attended_lessons/ls.published_lessons,1) end,
    'lessons',coalesce(ls.lessons,'[]'::jsonb),
    'review_status',case when v_role='administrator' then review.status end,
    'review_notes',case when v_role='administrator' then review.notes end
  ) order by r.mentee_name),'[]'::jsonb) into v_learners
  from roster r left join summaries s on s.mentee_id=r.mentee_id
  left join lesson_summaries ls on ls.mentee_id=r.mentee_id
  left join public.portal_progress_reviews review on review.cohort_id=p_cohort and review.mentee_id=r.mentee_id;

  if v_role in ('administrator','mentor') then
    -- Session counts reflect explicitly recorded status, never inferred attendance.
    -- Review turnaround comes from actual submitted/reviewed version timestamps.
    with assigned as (
      select a.mentor_id,p.full_name from public.mentor_assignments a join public.profiles p on p.id=a.mentor_id
        where a.cohort_id=p_cohort and (v_role='administrator' or a.mentor_id=v_actor)
    ), reviews as (
      select v.reviewed_by,count(*)::integer as reviews_completed,
        round(avg(extract(epoch from (v.reviewed_at-v.submitted_at))/3600)::numeric,1) as avg_review_hours
      from public.weekly_task_versions v join public.weekly_task_submissions s on s.id=v.submission_id
      join public.lessons l on l.id=s.lesson_id
      where l.cohort_id=p_cohort and v.reviewed_at is not null and v.submitted_at is not null and v.reviewed_at>=v.submitted_at
      group by v.reviewed_by
    )
    select coalesce(jsonb_agg(jsonb_build_object('mentor_id',a.mentor_id,'name',a.full_name,
      'groups',(select count(*) from public.mentor_groups g where g.cohort_id=p_cohort and g.lead_mentor_id=a.mentor_id),
      'mentees',(select count(*) from jsonb_array_elements(v_learners) e where e->>'mentor_id'=a.mentor_id::text and e->>'enrolment_status'='active'),
      'pending_reviews',(select coalesce(sum((e->>'pending_reviews')::integer),0) from jsonb_array_elements(v_learners) e where e->>'mentor_id'=a.mentor_id::text and e->>'enrolment_status'='active' and e->>'account_status'='active'),
      'scheduled_sessions',(select count(*) from public.live_sessions s where s.cohort_id=p_cohort and s.created_by=a.mentor_id and s.status='scheduled'),
      'sessions_completed',(select count(*) from public.live_sessions s where s.cohort_id=p_cohort and s.created_by=a.mentor_id and s.status='completed'),
      'past_unconfirmed_sessions',(select count(*) from public.live_sessions s where s.cohort_id=p_cohort and s.created_by=a.mentor_id and s.status='scheduled' and s.ends_at<now()),
      'reviews_completed',coalesce(r.reviews_completed,0),'avg_review_hours',r.avg_review_hours
    ) order by a.full_name),'[]'::jsonb) into v_mentors from assigned a left join reviews r on r.reviewed_by=a.mentor_id;
  end if;

  -- Feedback is private to its author and administrators, never its subject.
  select coalesce(jsonb_agg(jsonb_build_object('subject_id',f.subject_id,'subject_name',subject.full_name,
    'author_name',author.full_name,'author_role',f.author_role,'rating',f.rating,'strengths',f.strengths,
    'improvements',f.improvements,'updated_at',f.updated_at) order by f.updated_at desc),'[]'::jsonb) into v_feedback
  from public.portal_learning_feedback f join public.profiles subject on subject.id=f.subject_id join public.profiles author on author.id=f.author_id
  where f.cohort_id=p_cohort and (v_role='administrator' or f.author_id=v_actor);

  if v_role='mentee' then
    select coalesce(jsonb_agg(distinct jsonb_build_object('id',r.mentor_id,'name',r.mentor_name)),'[]'::jsonb) into v_targets
    from public.portal_perf_roster(v_actor,p_cohort) r where r.mentor_available and r.enrolment_status='active' and r.mentor_id is not null;
  elsif v_role='mentor' then
    select coalesce(jsonb_agg(jsonb_build_object('id',r.mentee_id,'name',r.mentee_name) order by r.mentee_name),'[]'::jsonb) into v_targets
    from public.portal_perf_roster(v_actor,p_cohort) r where r.enrolment_status='active' and r.account_status='active';
  else
    select coalesce(jsonb_agg(jsonb_build_object('cohort_id',a.cohort_id,'mentor_id',a.mentor_id,'mentor_name',p.full_name,'cohort_name',c.name) order by c.name,p.full_name),'[]'::jsonb)
      into v_assignments from public.mentor_assignments a join public.profiles p on p.id=a.mentor_id join public.cohorts c on c.id=a.cohort_id
      where c.id<>p_cohort and c.status in ('active','upcoming','completed') and p.role='mentor' and p.account_status='active';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('graduate_id',b.graduate_id,'graduate_name',p.full_name,'source_cohort_id',b.source_cohort_id,
    'source_cohort_name',source.name,'target_cohort_id',b.target_cohort_id,'target_cohort_name',target.name,
    'mentor_id',b.mentor_id,'mentor_name',mentor.full_name,'status',b.status,'notes',case when v_role='administrator' then b.notes end,
    'confirmed_at',b.confirmed_at,'completed_at',b.completed_at,'target_start_date',target.start_date,'target_end_date',target.end_date,'updated_at',b.updated_at) order by b.updated_at desc),'[]'::jsonb) into v_payback
  from public.portal_payback_commitments b join public.profiles p on p.id=b.graduate_id
  join public.cohorts source on source.id=b.source_cohort_id left join public.cohorts target on target.id=b.target_cohort_id
  left join public.profiles mentor on mentor.id=b.mentor_id
  where (b.source_cohort_id=p_cohort or b.target_cohort_id=p_cohort)
    and (v_role='administrator' or b.graduate_id=v_actor or b.mentor_id=v_actor);

  select coalesce(jsonb_agg(to_jsonb(s) order by s.starts_at),'[]'::jsonb) into v_sessions
    from public.portal_perf_sessions(v_actor,p_cohort) s where s.status='scheduled' and s.starts_at>=now() and s.starts_at<now()+interval '14 days';
  select coalesce(jsonb_agg(jsonb_build_object('week_number',d.week_number,'due_date',d.due_date) order by d.week_number),'[]'::jsonb) into v_deadlines
    from public.portal_performance_deadlines d where d.cohort_id=p_cohort;
  return jsonb_build_object('cohort',v_cohort,'learners',v_learners,'mentors',v_mentors,'feedback',v_feedback,'feedback_targets',v_targets,
    'payback',v_payback,'payback_assignments',v_assignments,'upcoming_sessions',v_sessions,'risk_weeks',v_risk,'deadlines',v_deadlines,
    'reminders_enabled',v_enabled);
end;
$$;

-- Reassert the existing RPC access boundary.
revoke all on function public.get_portal_performance_overview(),public.get_portal_performance(uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_portal_performance_overview(),public.get_portal_performance(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
