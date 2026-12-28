-- Academy performance is derived from approved weekly tasks, not a manual roll call.
begin;

create table public.portal_performance_settings (
  cohort_id uuid primary key references public.cohorts(id) on delete cascade,
  risk_weeks integer not null default 2 check (risk_weeks between 1 and 12)
);
create table public.portal_performance_deadlines (
  cohort_id uuid not null references public.cohorts(id) on delete cascade,
  week_number integer not null check(week_number between 1 and 104),
  due_date date not null, primary key(cohort_id,week_number)
);
create table public.portal_progress_reviews (
  cohort_id uuid not null references public.cohorts(id) on delete cascade,
  mentee_id uuid not null references public.profiles(id) on delete restrict,
  status text not null check(status in ('monitoring','contacted','resolved','recommend_disengagement')),
  notes text not null default '' check(length(notes)<=2000),
  updated_at timestamptz not null default now(),
  primary key(cohort_id,mentee_id)
);
create table public.portal_payback_commitments (
  source_cohort_id uuid not null references public.cohorts(id) on delete restrict,
  graduate_id uuid not null references public.profiles(id) on delete restrict,
  target_cohort_id uuid references public.cohorts(id) on delete restrict,
  mentor_id uuid references public.profiles(id) on delete restrict,
  status text not null check(status in ('pending','assigned','in_progress','completed','exempted')),
  notes text not null default '' check(length(notes)<=2000),
  confirmed_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  check(status in ('pending','exempted') or (target_cohort_id is not null and mentor_id is not null)),
  check(target_cohort_id is null or target_cohort_id<>source_cohort_id),
  primary key(source_cohort_id,graduate_id)
);
create table public.portal_learning_feedback (
  id uuid primary key default gen_random_uuid(),
  cohort_id uuid not null references public.cohorts(id) on delete restrict,
  group_id uuid references public.mentor_groups(id) on delete set null,
  author_id uuid not null references public.profiles(id) on delete restrict,
  subject_id uuid not null references public.profiles(id) on delete restrict,
  author_role text not null check(author_role in ('mentor','mentee')),
  rating integer not null check(rating between 1 and 5),
  strengths text not null default '' check(length(strengths)<=2000),
  improvements text not null default '' check(length(improvements)<=2000),
  updated_at timestamptz not null default now(),
  check(author_id<>subject_id),
  unique(cohort_id,author_id,subject_id)
);
create table public.portal_learning_reminder_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null default true
);
alter table public.portal_performance_settings enable row level security;
alter table public.portal_performance_deadlines enable row level security;
alter table public.portal_progress_reviews enable row level security;
alter table public.portal_payback_commitments enable row level security;
alter table public.portal_learning_feedback enable row level security;
alter table public.portal_learning_reminder_preferences enable row level security;
revoke all on public.portal_performance_settings,public.portal_performance_deadlines,public.portal_progress_reviews,
  public.portal_payback_commitments,public.portal_learning_feedback,public.portal_learning_reminder_preferences
  from public,anon,authenticated,service_role;
-- Only dependency counts are permitted to the account-management service.
grant select(cohort_id,mentee_id) on public.portal_progress_reviews to service_role;
grant select(source_cohort_id,graduate_id,mentor_id) on public.portal_payback_commitments to service_role;
grant select(id,author_id,subject_id) on public.portal_learning_feedback to service_role;

create function public.portal_perf_cohort_allowed(p_actor uuid,p_cohort uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(exists(select 1 from public.cohorts c where c.id=p_cohort and (
    public.portal_task_actor(p_actor)='administrator'
    or (public.portal_task_actor(p_actor)='mentor' and public.portal_chat_mentor_assigned(p_actor,c.id))
    or (public.portal_task_actor(p_actor)='mentee' and exists(
      select 1 from public.memberships m where m.cohort_id=c.id and m.mentee_id=p_actor))
  )),false);
$$;

create function public.portal_perf_roster(p_actor uuid,p_cohort uuid)
returns table(mentee_id uuid,mentee_name text,account_status text,enrolment_status text,group_id uuid,group_name text,mentor_id uuid,mentor_name text,mentor_available boolean)
language sql stable security definer set search_path='' as $$
  select m.mentee_id,coalesce(p.full_name,'Academy member'),p.account_status::text,m.status::text,g.id,g.name,g.lead_mentor_id,mentor.full_name,
    coalesce(public.portal_chat_mentor_assigned(g.lead_mentor_id,m.cohort_id),false)
  from public.memberships m join public.profiles p on p.id=m.mentee_id
  left join public.mentor_group_memberships gm on gm.cohort_id=m.cohort_id and gm.mentee_id=m.mentee_id
  left join public.mentor_groups g on g.id=gm.group_id and g.cohort_id=m.cohort_id
  left join public.profiles mentor on mentor.id=g.lead_mentor_id
  where m.cohort_id=p_cohort and public.portal_perf_cohort_allowed(p_actor,p_cohort) and (
    public.portal_task_actor(p_actor)='administrator'
    or (public.portal_task_actor(p_actor)='mentor' and g.lead_mentor_id=p_actor)
    or (public.portal_task_actor(p_actor)='mentee' and m.mentee_id=p_actor)
  );
$$;

-- Deadlines are local calendar dates in WAT. The default is the final day of
-- the cohort's numbered week; an admin can override it. With no cohort start
-- date or explicit deadline, no task is assumed overdue.
create function public.portal_perf_due(p_cohort uuid,p_week integer)
returns timestamptz language sql stable security definer set search_path='' as $$
  select ((coalesce(d.due_date,c.start_date::date+p_week*7-1)+1)::timestamp at time zone 'Africa/Lagos')
    from public.cohorts c left join public.portal_performance_deadlines d
      on d.cohort_id=c.id and d.week_number=p_week where c.id=p_cohort;
$$;

create function public.portal_perf_weeks(p_actor uuid,p_cohort uuid)
returns table(mentee_id uuid,week_number integer,required integer,approved integer,awaiting_review integer,needs_action integer,
  due_at timestamptz,attendance text,overdue boolean,assessed boolean)
language sql stable security definer set search_path='' as $$
  with tasks as (
    select r.mentee_id,r.mentor_available,r.enrolment_status,r.account_status,l.week_number::integer as week_number,
      coalesce(s.status,'not_submitted') as state
    from public.portal_perf_roster(p_actor,p_cohort) r
    join public.lessons l on l.cohort_id=p_cohort
    left join public.weekly_task_submissions s on s.lesson_id=l.id and s.mentee_id=r.mentee_id
    where (r.enrolment_status='active' and l.status='published' and nullif(trim(l.weekly_task),'') is not null and (l.group_id is null or l.group_id=r.group_id))
      or s.status in ('approved','completed')
  ), week_totals as (
    select t.mentee_id,t.week_number,count(*)::integer as required,
      count(*) filter(where t.state in ('approved','completed'))::integer as approved,
      count(*) filter(where t.state='submitted')::integer as awaiting_review,
      count(*) filter(where t.state not in ('approved','completed','submitted'))::integer as needs_action,
      bool_and(t.mentor_available and t.enrolment_status='active' and t.account_status='active') as actionable,
      public.portal_perf_due(p_cohort,t.week_number) as due_at
    from tasks t group by t.mentee_id,t.week_number
  )
  select a.mentee_id,a.week_number,a.required,a.approved,a.awaiting_review,a.needs_action,a.due_at,
    case when a.approved=a.required then 'attended'
      when not a.actionable then 'assignment_or_account_pending'
      when a.needs_action=0 and a.awaiting_review>0 then 'awaiting_review'
      when a.due_at is not null and a.due_at<=now() then 'overdue'
      else 'pending' end,
    coalesce(a.actionable and a.needs_action>0 and a.due_at<=now(),false),
    -- Future tasks and submissions waiting solely on mentor review are not
    -- counted against the learner's assessed attendance percentage.
    (a.approved=a.required or coalesce(a.actionable and a.needs_action>0 and a.due_at<=now(),false))
  from week_totals a;
$$;

create function public.portal_perf_sessions(p_actor uuid,p_cohort uuid)
returns table(id uuid,title text,starts_at timestamptz,ends_at timestamptz,status text,group_id uuid,created_by uuid)
language sql stable security definer set search_path='' as $$
  select s.id,s.title,s.starts_at,s.ends_at,s.status::text,s.group_id,s.created_by
  from public.live_sessions s
  where s.cohort_id=p_cohort and public.portal_perf_cohort_allowed(p_actor,p_cohort)
    and (public.portal_task_actor(p_actor)<>'mentee' or public.portal_chat_mentee_enrolled(p_actor,p_cohort)) and (
    public.portal_task_actor(p_actor)='administrator'
    or s.group_id is null
    or (public.portal_task_actor(p_actor)='mentor' and exists(select 1 from public.mentor_groups g where g.id=s.group_id and g.cohort_id=p_cohort and g.lead_mentor_id=p_actor))
    or (public.portal_task_actor(p_actor)='mentee' and exists(select 1 from public.mentor_group_memberships gm where gm.group_id=s.group_id and gm.cohort_id=p_cohort and gm.mentee_id=p_actor))
  );
$$;

create function public.list_portal_performance_cohorts()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'status',c.status) order by
    case c.status when 'active' then 0 when 'upcoming' then 1 else 2 end,c.start_date desc nulls last,c.name),'[]'::jsonb)
  from public.cohorts c where public.portal_perf_cohort_allowed(auth.uid(),c.id);
$$;

-- All-cohort summary for administrators; no personal feedback or notes.
create function public.get_portal_performance_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if public.portal_task_actor(auth.uid()) is distinct from 'administrator' then raise exception 'Administrator required' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'status',c.status,
    'active_mentees',coalesce(roster.total,0),'attended_weeks',coalesce(weekly.attended,0),
    'assessed_weeks',coalesce(weekly.assessed,0),'attendance_percent',
      case when weekly.assessed>0 then round(100.0*weekly.attended/weekly.assessed,1) end,
    'pending_reviews',coalesce(weekly.pending,0),'at_risk',coalesce(weekly.risk,0)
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
  ) weekly on true;
  return result;
end;
$$;
create function public.get_portal_performance(p_cohort uuid)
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
    'review_status',case when v_role='administrator' then review.status end,
    'review_notes',case when v_role='administrator' then review.notes end
  ) order by r.mentee_name),'[]'::jsonb) into v_learners
  from roster r left join summaries s on s.mentee_id=r.mentee_id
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

create function public.save_portal_performance_settings(p_cohort uuid,p_risk_weeks integer)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if public.portal_task_actor(auth.uid()) is distinct from 'administrator' then raise exception 'Administrator required' using errcode='42501'; end if;
  insert into public.portal_performance_settings(cohort_id,risk_weeks) values(p_cohort,p_risk_weeks)
    on conflict(cohort_id) do update set risk_weeks=excluded.risk_weeks;
  return true;
end;
$$;
create function public.save_portal_week_deadline(p_cohort uuid,p_week integer,p_due_date date)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if public.portal_task_actor(auth.uid()) is distinct from 'administrator' then raise exception 'Administrator required' using errcode='42501'; end if;
  if p_week not between 1 and 104 then raise exception 'Invalid week'; end if;
  if p_due_date is null then delete from public.portal_performance_deadlines where cohort_id=p_cohort and week_number=p_week;
  else insert into public.portal_performance_deadlines(cohort_id,week_number,due_date) values(p_cohort,p_week,p_due_date)
    on conflict(cohort_id,week_number) do update set due_date=excluded.due_date;
  end if;
  return true;
end;
$$;
create function public.save_portal_progress_review(p_cohort uuid,p_mentee uuid,p_status text,p_notes text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if public.portal_task_actor(auth.uid()) is distinct from 'administrator' then raise exception 'Administrator required' using errcode='42501'; end if;
  if not exists(select 1 from public.memberships where cohort_id=p_cohort and mentee_id=p_mentee) then raise exception 'Mentee is not enrolled in this cohort'; end if;
  insert into public.portal_progress_reviews(cohort_id,mentee_id,status,notes) values(p_cohort,p_mentee,p_status,coalesce(p_notes,''))
    on conflict(cohort_id,mentee_id) do update set status=excluded.status,notes=excluded.notes,updated_at=now();
  return true;
end;
$$;
create function public.save_portal_payback(p_source uuid,p_graduate uuid,p_target uuid,p_mentor uuid,p_status text,p_notes text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if public.portal_task_actor(auth.uid()) is distinct from 'administrator' then raise exception 'Administrator required' using errcode='42501'; end if;
  if not exists(select 1 from public.memberships where cohort_id=p_source and mentee_id=p_graduate) then raise exception 'Graduate not enrolled in source cohort'; end if;
  if (p_mentor is null) is distinct from (p_target is null) then raise exception 'Choose both a mentor account and target cohort'; end if;
  if p_target is not null and not public.portal_chat_mentor_assigned(p_mentor,p_target) then raise exception 'Mentor must already be assigned to the target cohort'; end if;
  if exists(select 1 from public.cohorts source join public.cohorts target on target.id=p_target
    where source.id=p_source and source.start_date is not null and target.start_date is not null and target.start_date<=source.start_date)
    then raise exception 'Select a later cohort for payback'; end if;
  insert into public.portal_payback_commitments(source_cohort_id,graduate_id,target_cohort_id,mentor_id,status,notes,completed_at)
    values(p_source,p_graduate,p_target,p_mentor,p_status,coalesce(p_notes,''),case when p_status='completed' then now() end)
    on conflict(source_cohort_id,graduate_id) do update set target_cohort_id=excluded.target_cohort_id,
      mentor_id=excluded.mentor_id,status=excluded.status,notes=excluded.notes,
      completed_at=case when excluded.status='completed' then coalesce(portal_payback_commitments.completed_at,now()) end,updated_at=now();
  return true;
end;
$$;
create function public.save_portal_learning_feedback(p_cohort uuid,p_subject uuid,p_rating integer,p_strengths text,p_improvements text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_role text:=public.portal_task_actor(v_actor); v_group uuid;
begin
  if v_role not in ('mentor','mentee') or v_role is null then raise exception 'Mentor or mentee required' using errcode='42501'; end if;
  select r.group_id into v_group from public.portal_perf_roster(v_actor,p_cohort) r
    where r.enrolment_status='active' and (v_role='mentor' and r.mentee_id=p_subject and r.account_status='active'
      or v_role='mentee' and r.mentee_id=v_actor and r.mentor_id=p_subject and r.mentor_available) limit 1;
  if v_group is null or p_subject=v_actor then raise exception 'Feedback is limited to current assigned mentor/mentee relationships' using errcode='42501'; end if;
  insert into public.portal_learning_feedback(cohort_id,group_id,author_id,subject_id,author_role,rating,strengths,improvements)
    values(p_cohort,v_group,v_actor,p_subject,v_role,p_rating,coalesce(p_strengths,''),coalesce(p_improvements,''))
    on conflict(cohort_id,author_id,subject_id) do update set rating=excluded.rating,strengths=excluded.strengths,
      improvements=excluded.improvements,updated_at=now(),group_id=excluded.group_id;
  return true;
end;
$$;
create function public.set_portal_learning_reminders(p_enabled boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if public.portal_task_actor(auth.uid()) not in ('mentor','mentee') or public.portal_task_actor(auth.uid()) is null then raise exception 'Active learner or mentor required' using errcode='42501'; end if;
  insert into public.portal_learning_reminder_preferences(user_id,enabled) values(auth.uid(),p_enabled)
    on conflict(user_id) do update set enabled=excluded.enabled;
  return true;
end;
$$;

revoke all on function public.portal_perf_cohort_allowed(uuid,uuid),public.portal_perf_roster(uuid,uuid),
  public.portal_perf_due(uuid,integer),public.portal_perf_weeks(uuid,uuid),public.portal_perf_sessions(uuid,uuid)
  from public,anon,authenticated,service_role;
revoke all on function public.list_portal_performance_cohorts(),public.get_portal_performance_overview(),public.get_portal_performance(uuid),
  public.save_portal_performance_settings(uuid,integer),public.save_portal_week_deadline(uuid,integer,date),
  public.save_portal_progress_review(uuid,uuid,text,text),public.save_portal_payback(uuid,uuid,uuid,uuid,text,text),
  public.save_portal_learning_feedback(uuid,uuid,integer,text,text),public.set_portal_learning_reminders(boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.list_portal_performance_cohorts(),public.get_portal_performance_overview(),public.get_portal_performance(uuid),
  public.save_portal_performance_settings(uuid,integer),public.save_portal_week_deadline(uuid,integer,date),
  public.save_portal_progress_review(uuid,uuid,text,text),public.save_portal_payback(uuid,uuid,uuid,uuid,text,text),
  public.save_portal_learning_feedback(uuid,uuid,integer,text,text),public.set_portal_learning_reminders(boolean) to authenticated;
-- Prevent a future meeting from being recorded as conducted.
create function public.portal_session_completion_guard()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.status::text='completed' and new.ends_at>now() then
    raise exception 'A live session cannot be marked completed before it ends';
  end if;
  return new;
end;
$$;
revoke all on function public.portal_session_completion_guard() from public,anon,authenticated,service_role;
create trigger portal_session_completion_guard before insert or update on public.live_sessions
  for each row execute function public.portal_session_completion_guard();
notify pgrst,'reload schema';
commit;
