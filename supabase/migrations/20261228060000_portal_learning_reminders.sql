-- Learning-reminder delivery is separate from chat notifications. Disabled
-- by default; only a trusted scheduled worker can access recipient addresses.
begin;
create table public.portal_learning_reminder_config (
  singleton boolean primary key default true check(singleton),
  mode text not null default 'off' check(mode in ('off','test','live')),
  test_recipient_id uuid,
  check(mode<>'test' or test_recipient_id is not null)
);
insert into public.portal_learning_reminder_config(singleton,mode) values(true,'off');
create table public.portal_learning_reminder_outbox (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  reminder_day date not null,
  state text not null default 'pending' check(state in ('pending','processing','sent','cancelled','failed')),
  attempts integer not null default 0 check(attempts>=0),
  claim_token uuid, lease_until timestamptz,
  available_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  last_error_code text,
  unique(recipient_id,reminder_day)
);
create index portal_learning_reminder_ready_idx on public.portal_learning_reminder_outbox(available_at) where state in ('pending','processing');
alter table public.portal_learning_reminder_config enable row level security;
alter table public.portal_learning_reminder_outbox enable row level security;
revoke all on public.portal_learning_reminder_config,public.portal_learning_reminder_outbox from public,anon,authenticated,service_role;

create function public.portal_learning_reminder_allowed(p_recipient uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(exists(
    select 1 from public.portal_learning_reminder_config c join auth.users u on u.id=p_recipient
    where (c.mode='live' or (c.mode='test' and c.test_recipient_id=p_recipient))
      and public.portal_task_actor(p_recipient) in ('mentor','mentee')
      and u.email_confirmed_at is not null and nullif(trim(u.email),'') is not null
      and coalesce((select p.enabled from public.portal_learning_reminder_preferences p where p.user_id=p_recipient),true)
  ),false);
$$;

create function public.portal_learning_reminder_activity(p_recipient uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.cohorts c where c.status in ('active','upcoming')
      and public.portal_perf_cohort_allowed(p_recipient,c.id) and (
        exists(select 1 from public.portal_perf_sessions(p_recipient,c.id) s
          where s.status='scheduled' and s.starts_at>now() and s.starts_at<=now()+interval '24 hours')
        or (c.status='active' and public.portal_task_actor(p_recipient)='mentee' and exists(
          select 1 from public.portal_perf_weeks(p_recipient,c.id) w where w.overdue))
        or (c.status='active' and public.portal_task_actor(p_recipient)='mentor' and exists(
          select 1 from public.portal_perf_weeks(p_recipient,c.id) w
          join public.portal_perf_roster(p_recipient,c.id) r on r.mentee_id=w.mentee_id
          where w.awaiting_review>0 and r.enrolment_status='active' and r.account_status='active' and r.mentor_available))
      )
  );
$$;
revoke all on function public.portal_learning_reminder_allowed(uuid),public.portal_learning_reminder_activity(uuid)
  from public,anon,authenticated,service_role;

create function public.claim_portal_learning_reminders(p_limit integer default 20)
returns table(job_id uuid,token uuid) language plpgsql security definer set search_path='' as $$
declare v_today date:=(now() at time zone 'Africa/Lagos')::date;
begin
  if not exists(select 1 from public.portal_learning_reminder_config where mode in ('test','live')) then return; end if;
  delete from public.portal_learning_reminder_outbox where state in ('sent','cancelled','failed') and reminder_day<v_today-30;
  update public.portal_learning_reminder_outbox o set state='failed',claim_token=null,lease_until=null,last_error_code='expired'
  where (o.state='pending' or (o.state='processing' and o.lease_until<=now())) and (o.reminder_day<v_today or o.attempts>=5);
  -- One digest per recipient per WAT calendar day, even if several cohorts
  -- or learning events are eligible. No task content or other addresses stored.
  insert into public.portal_learning_reminder_outbox(recipient_id,reminder_day)
  select p.id,v_today from public.profiles p
  where p.role in ('mentor','mentee') and public.portal_learning_reminder_allowed(p.id)
    and not exists(select 1 from public.portal_learning_reminder_outbox o where o.recipient_id=p.id and o.reminder_day=v_today)
    and public.portal_learning_reminder_activity(p.id)
  on conflict(recipient_id,reminder_day) do nothing;
  return query with picked as (
    select o.id from public.portal_learning_reminder_outbox o
    where o.reminder_day=v_today and o.available_at<=now() and o.attempts<5
      and public.portal_learning_reminder_allowed(o.recipient_id)
      and (o.state='pending' or (o.state='processing' and o.lease_until<=now()))
    order by o.available_at,o.id limit greatest(1,least(coalesce(p_limit,20),25)) for update skip locked
  )
  update public.portal_learning_reminder_outbox o set state='processing',attempts=o.attempts+1,
    claim_token=gen_random_uuid(),lease_until=now()+interval '5 minutes',last_error_code=null
    from picked where o.id=picked.id returning o.id,o.claim_token;
end;
$$;
create function public.get_portal_learning_reminder_delivery(p_job_id uuid,p_token uuid)
returns table(job_id uuid,recipient_email text) language sql stable security definer set search_path='' as $$
  select o.id,u.email::text from public.portal_learning_reminder_outbox o join auth.users u on u.id=o.recipient_id
  where o.id=p_job_id and o.claim_token=p_token and o.state='processing' and o.lease_until>now()
    and o.reminder_day=(now() at time zone 'Africa/Lagos')::date
    and public.portal_learning_reminder_allowed(o.recipient_id) and public.portal_learning_reminder_activity(o.recipient_id);
$$;
create function public.finish_portal_learning_reminder(p_job_id uuid,p_token uuid,p_outcome text,p_error_code text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare affected integer;
begin
  if p_outcome is null or p_outcome not in ('sent','retry','cancelled','failed') then raise exception 'Invalid outcome'; end if;
  update public.portal_learning_reminder_outbox o set
    state=case when p_outcome='retry' then case when o.attempts<5 then 'pending' else 'failed' end else p_outcome end,
    claim_token=null,lease_until=null,sent_at=case when p_outcome='sent' then now() else o.sent_at end,
    available_at=case when p_outcome='retry' then now()+interval '5 minutes' else o.available_at end,
    last_error_code=case when p_error_code ~ '^[a-z0-9_]{1,48}$' then p_error_code end
  where o.id=p_job_id and o.claim_token=p_token and o.state='processing';
  get diagnostics affected=row_count; return affected=1;
end;
$$;
revoke all on function public.claim_portal_learning_reminders(integer),public.get_portal_learning_reminder_delivery(uuid,uuid),
  public.finish_portal_learning_reminder(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.claim_portal_learning_reminders(integer),public.get_portal_learning_reminder_delivery(uuid,uuid),
  public.finish_portal_learning_reminder(uuid,uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
