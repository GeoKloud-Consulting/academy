-- Review of existing published weekly tasks. No changes to lessons or chat notification workers.
begin;

create table public.weekly_task_settings (
  cohort_id uuid primary key references public.cohorts(id) on delete cascade,
  google_form_url text not null,
  updated_at timestamptz not null default now()
);
create table public.weekly_task_submissions (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.lessons(id) on delete restrict,
  mentee_id uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'draft' check(status in ('draft','submitted','changes_requested','approved','completed')),
  current_version integer not null default 1 check(current_version>0),
  linkedin_url text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(lesson_id,mentee_id),
  check((status='completed')=(completed_at is not null and linkedin_url is not null))
);
create index weekly_task_submissions_mentee_idx on public.weekly_task_submissions(mentee_id);
create table public.weekly_task_versions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.weekly_task_submissions(id) on delete restrict,
  version integer not null check(version>0),
  caption text not null default '' check(length(caption)<=5000),
  notes text not null default '' check(length(notes)<=5000),
  work_url text,
  task_snapshot text,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  decision text check(decision in ('approved','changes_requested')),
  feedback text check(length(feedback)<=5000),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  unique(submission_id,version)
);
create table public.weekly_task_files (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.weekly_task_versions(id) on delete restrict,
  file_name text not null,
  storage_path text not null unique,
  mime_type text not null,
  size_bytes bigint not null check(size_bytes between 1 and 10485760),
  created_at timestamptz not null default now()
);
create index weekly_task_files_version_idx on public.weekly_task_files(version_id);
alter table public.weekly_task_settings enable row level security;
alter table public.weekly_task_submissions enable row level security;
alter table public.weekly_task_versions enable row level security;
alter table public.weekly_task_files enable row level security;
revoke all on public.weekly_task_settings,public.weekly_task_submissions,public.weekly_task_versions,public.weekly_task_files
  from public,anon,authenticated,service_role;
-- Existing permanent-deletion review may count submissions; all other
-- access is through narrowly scoped RPCs. Do not cascade-delete private work.
grant select(id,mentee_id) on public.weekly_task_submissions to service_role;

create function public.portal_task_actor(p_actor uuid)
returns text language sql stable security definer set search_path='' as $$
  select p.role::text from public.profiles p where p.id=p_actor and p.account_status='active'
    and p.must_change_password=false and p.role in ('administrator','mentor','mentee');
$$;

-- A cohort-wide lesson goes to the mentee's currently assigned group mentor.
-- A group-specific lesson never crosses into another group.
create function public.portal_task_group(p_lesson uuid,p_mentee uuid)
returns uuid language sql stable security definer set search_path='' as $$
  select g.id from public.lessons l
  join public.mentor_group_memberships gm on gm.cohort_id=l.cohort_id and gm.mentee_id=p_mentee
  join public.mentor_groups g on g.id=gm.group_id and g.cohort_id=l.cohort_id
  where l.id=p_lesson and (l.group_id is null or l.group_id=g.id)
    and public.portal_chat_mentee_enrolled(p_mentee,l.cohort_id)
    and public.portal_chat_mentor_assigned(g.lead_mentor_id,l.cohort_id)
    and public.portal_task_actor(g.lead_mentor_id)='mentor'
  limit 1;
$$;
create function public.portal_task_can_review(p_actor uuid,p_submission uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.portal_task_actor(p_actor)='mentor' and exists(
    select 1 from public.weekly_task_submissions s
    join public.mentor_groups g on g.id=public.portal_task_group(s.lesson_id,s.mentee_id)
    where s.id=p_submission and g.lead_mentor_id=p_actor),false);
$$;
create function public.portal_task_can_view(p_actor uuid,p_submission uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(exists(select 1 from public.weekly_task_submissions s
    where s.id=p_submission and (
      public.portal_task_actor(p_actor)='administrator'
      or (public.portal_task_actor(p_actor)='mentee' and s.mentee_id=p_actor)
      or (public.portal_task_can_review(p_actor,s.id) and exists(
        select 1 from public.weekly_task_versions v where v.submission_id=s.id and v.submitted_at is not null))
    )),false);
$$;
create function public.portal_task_can_edit(p_actor uuid,p_version uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.portal_task_actor(p_actor)='mentee' and exists(
    select 1 from public.weekly_task_versions v join public.weekly_task_submissions s on s.id=v.submission_id
    join public.lessons l on l.id=s.lesson_id
    where v.id=p_version and s.mentee_id=p_actor and s.status='draft' and v.version=s.current_version
      and v.submitted_at is null and l.status='published' and nullif(trim(l.weekly_task),'') is not null
      and public.portal_task_group(s.lesson_id,s.mentee_id) is not null),false);
$$;
create function public.portal_task_url_ok(p_url text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(length(p_url)<=2048 and p_url ~ '^https://[A-Za-z0-9.-]+(/|[?]|$)'
    and p_url !~ '[[:space:][:cntrl:]]' and position(chr(92) in p_url)=0,false);
$$;
create function public.portal_task_form_ok(p_url text)
returns boolean language sql immutable set search_path='' as $$
  select public.portal_task_url_ok(p_url) and
    (p_url ~ '^https://forms[.]gle/[A-Za-z0-9_-]+([?][^#]*)?$'
     or p_url ~ '^https://docs[.]google[.]com/forms/d/(e/)?[A-Za-z0-9_-]+/viewform([?][^#]*)?$');
$$;
create function public.portal_task_linkedin_ok(p_url text)
returns boolean language sql immutable set search_path='' as $$
  select public.portal_task_url_ok(p_url) and
    p_url ~ '^https://(www[.])?linkedin[.]com/(posts/|feed/update/|pulse/)[^/?#].*$';
$$;
revoke all on function public.portal_task_actor(uuid),public.portal_task_group(uuid,uuid),
  public.portal_task_can_review(uuid,uuid),public.portal_task_can_view(uuid,uuid),public.portal_task_can_edit(uuid,uuid),
  public.portal_task_url_ok(text),public.portal_task_form_ok(text),public.portal_task_linkedin_ok(text)
  from public,anon,authenticated,service_role;

-- One private bucket, with restrictive guards in addition to permissive
-- rules, so an older broad storage policy cannot expose task files.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('weekly-task-submissions','weekly-task-submissions',false,10485760,
  array['image/png','image/jpeg','image/webp','application/pdf','application/zip','application/x-zip-compressed','text/csv'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create function public.portal_task_storage_allowed(p_path text,p_action text)
returns boolean language plpgsql volatile security definer set search_path='' as $$
begin
  -- Serialize Storage writes with submission/review transitions.
  if p_action in ('insert','delete') then
    perform 1 from public.weekly_task_submissions s
      join public.weekly_task_versions v on v.submission_id=s.id
      join public.weekly_task_files f on f.version_id=v.id
      where f.storage_path=p_path for update of s;
  end if;
  return exists(select 1 from public.weekly_task_files f
    join public.weekly_task_versions v on v.id=f.version_id
    join public.weekly_task_submissions s on s.id=v.submission_id
    where f.storage_path=p_path and (
      (p_action='read' and public.portal_task_can_view(auth.uid(),s.id)
        and (v.submitted_at is not null or public.portal_task_actor(auth.uid())='administrator' or s.mentee_id=auth.uid()))
      or (p_action in ('insert','delete') and public.portal_task_can_edit(auth.uid(),v.id))
    ));
end;
$$;
revoke all on function public.portal_task_storage_allowed(text,text) from public,anon,service_role;
grant execute on function public.portal_task_storage_allowed(text,text) to authenticated;

create policy weekly_task_read on storage.objects for select to authenticated
  using(bucket_id='weekly-task-submissions' and public.portal_task_storage_allowed(name,'read'));
create policy weekly_task_read_guard on storage.objects as restrictive for select to authenticated
  using(bucket_id<>'weekly-task-submissions' or public.portal_task_storage_allowed(name,'read'));
create policy weekly_task_insert on storage.objects for insert to authenticated
  with check(bucket_id='weekly-task-submissions' and public.portal_task_storage_allowed(name,'insert'));
create policy weekly_task_insert_guard on storage.objects as restrictive for insert to authenticated
  with check(bucket_id<>'weekly-task-submissions' or public.portal_task_storage_allowed(name,'insert'));
create policy weekly_task_delete on storage.objects for delete to authenticated
  using(bucket_id='weekly-task-submissions' and public.portal_task_storage_allowed(name,'delete'));
create policy weekly_task_delete_guard on storage.objects as restrictive for delete to authenticated
  using(bucket_id<>'weekly-task-submissions' or public.portal_task_storage_allowed(name,'delete'));
create policy weekly_task_update_guard on storage.objects as restrictive for update to authenticated
  using(bucket_id<>'weekly-task-submissions') with check(bucket_id<>'weekly-task-submissions');
create policy weekly_task_anon_guard on storage.objects as restrictive for all to anon
  using(bucket_id<>'weekly-task-submissions') with check(bucket_id<>'weekly-task-submissions');

create function public.set_weekly_task_form(p_cohort uuid,p_url text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if public.portal_task_actor(auth.uid()) is distinct from 'administrator' then
    raise exception 'Administrator access required' using errcode='42501'; end if;
  if not exists(select 1 from public.cohorts c where c.id=p_cohort) then raise exception 'Unknown cohort'; end if;
  if nullif(trim(p_url),'') is null then
    delete from public.weekly_task_settings where cohort_id=p_cohort; return true;
  end if;
  if not public.portal_task_form_ok(trim(p_url)) then raise exception 'Use a Google Forms responder link (forms.gle or /viewform)'; end if;
  insert into public.weekly_task_settings(cohort_id,google_form_url) values(p_cohort,trim(p_url))
    on conflict(cohort_id) do update set google_form_url=excluded.google_form_url,updated_at=now();
  return true;
end;
$$;

-- Roster + actual submissions, scoped by cohort and optionally group.
-- Unstarted tasks are visible to the relevant mentor/admin. Draft content
-- remains private until a version is submitted. Historical submissions are
-- retained for the administrator and their original mentee.
create function public.list_weekly_task_workspace(p_cohort uuid,p_group uuid default null)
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
  ), candidates as (
    select e.lesson_id,e.mentee_id,e.group_id from eligible e
    where e.group_id is not null and (p_group is null or e.group_id=p_group)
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
    'status',case when s.id is null or not public.portal_task_can_view(auth.uid(),s.id) then 'not_submitted'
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

-- A small in-portal attention count. Does not read captions, links, or files.
create function public.get_weekly_task_attention(p_cohort uuid,p_group uuid default null)
returns integer language sql stable security definer set search_path='' as $$
  select count(*)::integer from public.weekly_task_submissions s
  join public.lessons l on l.id=s.lesson_id
  where l.cohort_id=p_cohort
    and (p_group is null or public.portal_task_actor(auth.uid())='mentee'
      or public.portal_task_group(s.lesson_id,s.mentee_id)=p_group
      or (public.portal_task_actor(auth.uid())='administrator' and l.group_id=p_group))
    and ((public.portal_task_actor(auth.uid())='mentee' and s.mentee_id=auth.uid() and s.status in ('changes_requested','approved'))
      or (s.status='submitted' and (public.portal_task_actor(auth.uid())='administrator' or public.portal_task_can_review(auth.uid(),s.id))));
$$;

create function public.get_weekly_task_detail(p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb; v_role text:=public.portal_task_actor(auth.uid());
begin
  if not public.portal_task_can_view(auth.uid(),p_submission) then raise exception 'Submission access denied' using errcode='42501'; end if;
  select jsonb_build_object('id',s.id,'lesson_id',l.id,'title',l.title,'week_number',l.week_number,
    'weekly_task',l.weekly_task,'mentee_name',p.full_name,'current_version',s.current_version,
    'status',case when v_role='mentor' and s.status='draft' then 'revising' else s.status end,
    'linkedin_url',s.linkedin_url,'completed_at',s.completed_at,
    'can_review',s.status='submitted' and public.portal_task_can_review(auth.uid(),s.id),
    'can_edit',v_role='mentee' and s.mentee_id=auth.uid() and s.status='draft'
      and exists(select 1 from public.weekly_task_versions v where v.submission_id=s.id and v.version=s.current_version
        and public.portal_task_can_edit(auth.uid(),v.id)),
    'can_revise',v_role='mentee' and s.mentee_id=auth.uid() and s.status='changes_requested'
      and l.status='published' and nullif(trim(l.weekly_task),'') is not null
      and public.portal_task_group(s.lesson_id,s.mentee_id) is not null,
    'can_complete',v_role='mentee' and s.mentee_id=auth.uid() and s.status='approved',
    'form_url',case when v_role='mentee' and s.mentee_id=auth.uid() and s.status in ('approved','completed')
      then settings.google_form_url end,
    'versions',coalesce((select jsonb_agg(jsonb_build_object(
      'id',v.id,'version',v.version,'caption',v.caption,'notes',v.notes,'work_url',v.work_url,'task_snapshot',v.task_snapshot,
      'submitted_at',v.submitted_at,'decision',v.decision,'feedback',v.feedback,'reviewed_at',v.reviewed_at,
      'reviewer_name',coalesce(reviewer.full_name,''),
      'files',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'file_name',f.file_name,
        'storage_path',f.storage_path,'size_bytes',f.size_bytes,
        'uploaded',exists(select 1 from storage.objects o where o.bucket_id='weekly-task-submissions' and o.name=f.storage_path))
        order by f.created_at) from public.weekly_task_files f where f.version_id=v.id),'[]'::jsonb))
      order by v.version desc)
      from public.weekly_task_versions v left join public.profiles reviewer on reviewer.id=v.reviewed_by
      where v.submission_id=s.id and (v.submitted_at is not null or v_role='administrator' or s.mentee_id=auth.uid())
    ),'[]'::jsonb))
    into v_result from public.weekly_task_submissions s join public.lessons l on l.id=s.lesson_id
    join public.profiles p on p.id=s.mentee_id left join public.weekly_task_settings settings on settings.cohort_id=l.cohort_id
    where s.id=p_submission;
  return v_result;
end;
$$;

create function public.start_weekly_task(p_lesson uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_s public.weekly_task_submissions%rowtype; v_prior public.weekly_task_versions%rowtype;
begin
  if public.portal_task_actor(auth.uid()) is distinct from 'mentee'
    or public.portal_task_group(p_lesson,auth.uid()) is null
    or not exists(select 1 from public.lessons l where l.id=p_lesson and l.status='published'
      and nullif(trim(l.weekly_task),'') is not null)
  then raise exception 'You do not have an assigned published task' using errcode='42501'; end if;
  insert into public.weekly_task_submissions(lesson_id,mentee_id) values(p_lesson,auth.uid())
    on conflict(lesson_id,mentee_id) do nothing;
  select * into v_s from public.weekly_task_submissions s where s.lesson_id=p_lesson and s.mentee_id=auth.uid() for update;
  if v_s.status='changes_requested' then
    select * into v_prior from public.weekly_task_versions v where v.submission_id=v_s.id and v.version=v_s.current_version;
    update public.weekly_task_submissions set status='draft',current_version=v_s.current_version+1,updated_at=now() where id=v_s.id;
    insert into public.weekly_task_versions(submission_id,version,caption,notes,work_url)
      values(v_s.id,v_s.current_version+1,v_prior.caption,v_prior.notes,v_prior.work_url);
  elsif v_s.status='draft' then
    insert into public.weekly_task_versions(submission_id,version) values(v_s.id,v_s.current_version)
      on conflict(submission_id,version) do nothing;
  else raise exception 'This task is already submitted or approved'; end if;
  return v_s.id;
end;
$$;

create function public.reserve_weekly_task_file(p_version uuid,p_name text,p_mime text,p_size bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_s uuid; v_id uuid:=gen_random_uuid(); v_path text;
begin
  select s.id into v_s from public.weekly_task_versions v join public.weekly_task_submissions s on s.id=v.submission_id
    where v.id=p_version for update of s;
  if not public.portal_task_can_edit(auth.uid(),p_version) then raise exception 'Draft access denied' using errcode='42501'; end if;
  if p_name is null or length(trim(p_name)) not between 1 and 180 or p_name ~ '[/[:cntrl:]]' or position(chr(92) in p_name)>0
    or p_mime is null or p_mime not in ('image/png','image/jpeg','image/webp','application/pdf','application/zip','application/x-zip-compressed','text/csv')
    or p_size is null or p_size not between 1 and 10485760
  then raise exception 'Invalid attachment. Use PNG, JPEG, WebP, PDF, CSV or ZIP, up to 10 MB.'; end if;
  if (select count(*) from public.weekly_task_files f where f.version_id=p_version)>=5 then
    raise exception 'Maximum of five attachments per version'; end if;
  v_path:=auth.uid()::text||'/'||p_version::text||'/'||v_id::text;
  insert into public.weekly_task_files(id,version_id,file_name,storage_path,mime_type,size_bytes)
    values(v_id,p_version,trim(p_name),v_path,p_mime,p_size);
  return jsonb_build_object('id',v_id,'storage_path',v_path);
end;
$$;

create function public.discard_weekly_task_file(p_file uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_f public.weekly_task_files%rowtype; v_s uuid;
begin
  select f.* into v_f from public.weekly_task_files f where f.id=p_file;
  if v_f.id is null then return false; end if;
  select s.id into v_s from public.weekly_task_versions v join public.weekly_task_submissions s on s.id=v.submission_id
    where v.id=v_f.version_id for update of s;
  if not public.portal_task_can_edit(auth.uid(),v_f.version_id) then raise exception 'Draft access denied' using errcode='42501'; end if;
  if exists(select 1 from storage.objects o where o.bucket_id='weekly-task-submissions' and o.name=v_f.storage_path) then
    raise exception 'Remove the stored attachment before removing its record'; end if;
  delete from public.weekly_task_files where id=p_file;
  return found;
end;
$$;

create function public.save_weekly_task_draft(p_version uuid,p_caption text,p_notes text,p_work_url text,p_submit boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_s uuid; v_url text:=nullif(trim(p_work_url),'');
begin
  select s.id into v_s from public.weekly_task_versions v join public.weekly_task_submissions s on s.id=v.submission_id
    where v.id=p_version for update of s;
  if not public.portal_task_can_edit(auth.uid(),p_version) then raise exception 'Draft access denied' using errcode='42501'; end if;
  if length(coalesce(p_caption,''))>5000 or length(coalesce(p_notes,''))>5000
    or (v_url is not null and not public.portal_task_url_ok(v_url)) then raise exception 'Use valid HTTPS links and text up to 5,000 characters'; end if;
  if p_submit then
    if nullif(trim(p_caption),'') is null then raise exception 'Add your proposed LinkedIn caption'; end if;
    if exists(select 1 from public.weekly_task_files f where f.version_id=p_version and not exists(
      select 1 from storage.objects o where o.bucket_id='weekly-task-submissions' and o.name=f.storage_path))
    then raise exception 'Finish or remove incomplete attachments first'; end if;
    if v_url is null and not exists(select 1 from public.weekly_task_files f where f.version_id=p_version) then
      raise exception 'Upload your work or provide a work link'; end if;
  end if;
  update public.weekly_task_versions set caption=coalesce(p_caption,''),notes=coalesce(p_notes,''),work_url=v_url,
    submitted_at=case when p_submit then clock_timestamp() else null end,
    task_snapshot=case when p_submit then (select l.weekly_task from public.lessons l join public.weekly_task_submissions s on s.lesson_id=l.id where s.id=v_s) else null end
    where id=p_version;
  update public.weekly_task_submissions set status=case when p_submit then 'submitted' else 'draft' end,updated_at=now() where id=v_s;
  return true;
end;
$$;

create function public.review_weekly_task(p_submission uuid,p_version integer,p_decision text,p_feedback text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_s public.weekly_task_submissions%rowtype;
begin
  select * into v_s from public.weekly_task_submissions s where s.id=p_submission for update;
  if not public.portal_task_can_review(auth.uid(),p_submission) then raise exception 'Only the assigned mentor can review this task' using errcode='42501'; end if;
  if v_s.status is distinct from 'submitted' or v_s.current_version is distinct from p_version then raise exception 'This submission changed; refresh before reviewing'; end if;
  if p_decision is null or p_decision not in ('approved','changes_requested') or length(coalesce(p_feedback,''))>5000
    or (p_decision='changes_requested' and nullif(trim(p_feedback),'') is null)
  then raise exception 'Provide feedback when requesting corrections'; end if;
  update public.weekly_task_versions set decision=p_decision,feedback=nullif(trim(p_feedback),''),reviewed_at=clock_timestamp(),reviewed_by=auth.uid()
    where submission_id=p_submission and version=p_version and submitted_at is not null and decision is null;
  if not found then raise exception 'This version has already been reviewed'; end if;
  update public.weekly_task_submissions set status=p_decision,updated_at=now() where id=p_submission;
  return true;
end;
$$;

create function public.complete_weekly_task(p_submission uuid,p_version integer,p_linkedin_url text,p_form_confirmed boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_s public.weekly_task_submissions%rowtype;
begin
  select * into v_s from public.weekly_task_submissions s where s.id=p_submission for update;
  if public.portal_task_actor(auth.uid()) is distinct from 'mentee' or v_s.mentee_id is distinct from auth.uid() then
    raise exception 'Submission access denied' using errcode='42501'; end if;
  if v_s.status is distinct from 'approved' or v_s.current_version is distinct from p_version then
    raise exception 'Mentor approval is required before completing the task'; end if;
  if p_form_confirmed is distinct from true or not public.portal_task_linkedin_ok(trim(p_linkedin_url))
    or not exists(select 1 from public.lessons l join public.weekly_task_settings f on f.cohort_id=l.cohort_id where l.id=v_s.lesson_id)
  then raise exception 'Provide the LinkedIn post link and confirm submitting the Google Form'; end if;
  update public.weekly_task_submissions set status='completed',linkedin_url=trim(p_linkedin_url),
    completed_at=clock_timestamp(),updated_at=now() where id=p_submission;
  return true;
end;
$$;

revoke all on function public.set_weekly_task_form(uuid,text),public.list_weekly_task_workspace(uuid,uuid),
  public.get_weekly_task_attention(uuid,uuid),public.get_weekly_task_detail(uuid),public.start_weekly_task(uuid),public.reserve_weekly_task_file(uuid,text,text,bigint),
  public.discard_weekly_task_file(uuid),public.save_weekly_task_draft(uuid,text,text,text,boolean),
  public.review_weekly_task(uuid,integer,text,text),public.complete_weekly_task(uuid,integer,text,boolean)
  from public,anon,service_role;
grant execute on function public.set_weekly_task_form(uuid,text),public.list_weekly_task_workspace(uuid,uuid),
  public.get_weekly_task_attention(uuid,uuid),public.get_weekly_task_detail(uuid),public.start_weekly_task(uuid),public.reserve_weekly_task_file(uuid,text,text,bigint),
  public.discard_weekly_task_file(uuid),public.save_weekly_task_draft(uuid,text,text,text,boolean),
  public.review_weekly_task(uuid,integer,text,text),public.complete_weekly_task(uuid,integer,text,boolean)
  to authenticated;
notify pgrst,'reload schema';
commit;
