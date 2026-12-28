-- Calendar notices are separate from digest and chat delivery. No historical
-- backfill: only new or materially changed scheduled sessions are tracked.
begin;
create table public.portal_class_calendar_config (
  singleton boolean primary key default true check(singleton),
  mode text not null default 'off' check(mode in ('off','test','live')),
  test_recipient_id uuid,
  test_session_id uuid,
  check(mode<>'test' or (test_recipient_id is not null and test_session_id is not null))
);
insert into public.portal_class_calendar_config(singleton) values(true);

-- A small tombstone survives session deletion so a previously invited
-- participant can be notified without exposing any new session details.
create table public.portal_class_calendar_events (
  session_id uuid primary key,
  revision integer not null default 1 check(revision>0),
  status text not null check(status in ('scheduled','cancelled','closed')),
  retain_until timestamptz not null
);
create table public.portal_class_calendar_outbox (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.portal_class_calendar_events(session_id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  event_revision integer not null,
  sequence integer not null default 0 check(sequence>=0),
  action text not null check(action in ('request','cancel')),
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  stamp timestamptz not null default now(),
  state text not null default 'pending' check(state in ('pending','processing','sent','skipped','failed')),
  attempts integer not null default 0 check(attempts>=0),
  claim_token uuid,
  lease_until timestamptz,
  available_at timestamptz not null default now(),
  -- Set before a validated request leaves the DB; even an uncertain provider
  -- timeout can warrant a later cancellation. No email addresses stored.
  last_request_start timestamptz,
  last_request_end timestamptz,
  last_error_code text,
  unique(session_id,recipient_id),
  check(ends_at>starts_at),
  check((last_request_start is null)=(last_request_end is null))
);
create index portal_class_calendar_ready_idx on public.portal_class_calendar_outbox(available_at)
  where state in ('pending','processing');
alter table public.portal_class_calendar_config enable row level security;
alter table public.portal_class_calendar_events enable row level security;
alter table public.portal_class_calendar_outbox enable row level security;
revoke all on public.portal_class_calendar_config,public.portal_class_calendar_events,public.portal_class_calendar_outbox
  from public,anon,authenticated,service_role;

create function public.portal_track_class_calendar()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_status text; v_end timestamptz;
begin
  if tg_op='DELETE' then
    v_id:=old.id;
    v_status:=case when old.ends_at>now() then 'cancelled' else 'closed' end;
    v_end:=old.ends_at;
    if not exists(select 1 from public.portal_class_calendar_events e where e.session_id=v_id) then return old; end if;
  else
    if tg_op='UPDATE' and
       row(old.cohort_id,old.group_id,old.title,old.starts_at,old.ends_at,old.status,old.meeting_platform,old.meeting_url,old.meeting_password)
       is not distinct from
       row(new.cohort_id,new.group_id,new.title,new.starts_at,new.ends_at,new.status,new.meeting_platform,new.meeting_url,new.meeting_password)
      then return new; end if;
    v_id:=new.id; v_end:=new.ends_at;
    v_status:=case when new.status='scheduled' and new.starts_at>now() and new.ends_at>new.starts_at then 'scheduled'
      when new.status='cancelled' then 'cancelled' else 'closed' end;
    if v_status<>'scheduled' and not exists(select 1 from public.portal_class_calendar_events e where e.session_id=v_id)
      then return new; end if;
  end if;
  insert into public.portal_class_calendar_events(session_id,status,retain_until)
    values(v_id,v_status,greatest(now(),v_end)+interval '30 days')
  on conflict(session_id) do update set revision=portal_class_calendar_events.revision+1,
    status=excluded.status,retain_until=greatest(portal_class_calendar_events.retain_until,excluded.retain_until);
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
create trigger portal_track_class_calendar after insert or update or delete on public.live_sessions
  for each row execute function public.portal_track_class_calendar();

-- Access matches group/cohort rules; only active mentors and enrolled mentees.
-- The invitation body links to the portal, never to a private meeting URL.
create function public.portal_class_calendar_scope(p_session uuid,p_recipient uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.live_sessions s join public.cohorts c on c.id=s.cohort_id
    where s.id=p_session and c.status in ('active','upcoming')
      and (
        (public.portal_task_actor(p_recipient)='mentor' and public.portal_chat_mentor_assigned(p_recipient,s.cohort_id)
          and (s.group_id is null or exists(select 1 from public.mentor_groups g
            where g.id=s.group_id and g.cohort_id=s.cohort_id and g.lead_mentor_id=p_recipient)))
        or (public.portal_task_actor(p_recipient)='mentee' and public.portal_chat_mentee_enrolled(p_recipient,s.cohort_id)
          and (s.group_id is null or exists(select 1 from public.mentor_group_memberships gm
            where gm.group_id=s.group_id and gm.cohort_id=s.cohort_id and gm.mentee_id=p_recipient)))
      ));
$$;

create function public.portal_class_calendar_recipient_allowed(p_session uuid,p_recipient uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.portal_class_calendar_config cfg join auth.users u on u.id=p_recipient
    where (cfg.mode='live' or (cfg.mode='test' and cfg.test_session_id=p_session and cfg.test_recipient_id=p_recipient))
      and public.portal_task_actor(p_recipient) in ('mentor','mentee')
      and u.email_confirmed_at is not null and nullif(trim(u.email),'') is not null
      and coalesce((select p.enabled from public.portal_learning_reminder_preferences p where p.user_id=p_recipient),true));
$$;

create function public.portal_class_calendar_request_needed(p_session uuid,p_recipient uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.portal_class_calendar_events e join public.live_sessions s on s.id=e.session_id
    where e.session_id=p_session and e.status='scheduled' and s.status='scheduled'
      and s.starts_at>now() and s.ends_at>s.starts_at
      and public.portal_class_calendar_scope(e.session_id,p_recipient));
$$;
create function public.portal_class_calendar_cancel_needed(p_session uuid,p_recipient uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.portal_class_calendar_events e
    where e.session_id=p_session and (e.status<>'scheduled' or not public.portal_class_calendar_scope(p_session,p_recipient)));
$$;

-- Only one reconciliation at a time. Per-recipient payloads are stable
-- throughout retries; the next version waits until the current lease finishes.
create function public.claim_portal_class_calendar(p_limit integer default 15)
returns table(job_id uuid,token uuid) language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.portal_class_calendar_config where mode in ('test','live')) then return; end if;
  if not pg_catalog.pg_try_advisory_xact_lock(725418,290001) then return; end if;
  delete from public.portal_class_calendar_events e where e.retain_until<now()
    and not exists(select 1 from public.portal_class_calendar_outbox o where o.session_id=e.session_id and o.state='processing' and o.lease_until>now());
  update public.portal_class_calendar_outbox o set state='failed',claim_token=null,lease_until=null,last_error_code='attempt_limit'
    where o.attempts>=5 and (o.state='pending' or (o.state='processing' and o.lease_until<=now()));

  insert into public.portal_class_calendar_outbox as o(session_id,recipient_id,event_revision,action,title,starts_at,ends_at)
  select e.session_id,p.recipient_id,e.revision,'request',left(s.title,240),s.starts_at,s.ends_at
  from public.portal_class_calendar_events e join public.live_sessions s on s.id=e.session_id
  cross join lateral (
    select m.mentee_id as recipient_id from public.memberships m where m.cohort_id=s.cohort_id and m.status='active'
    union
    select a.mentor_id from public.mentor_assignments a where a.cohort_id=s.cohort_id
  ) p
  where e.status='scheduled' and s.status='scheduled' and s.starts_at>now() and s.ends_at>s.starts_at
    and public.portal_class_calendar_scope(e.session_id,p.recipient_id)
    and public.portal_class_calendar_recipient_allowed(e.session_id,p.recipient_id)
  on conflict(session_id,recipient_id) do update set
    event_revision=excluded.event_revision,sequence=o.sequence+1,action='request',
    title=excluded.title,starts_at=excluded.starts_at,ends_at=excluded.ends_at,stamp=now(),
    state='pending',attempts=0,claim_token=null,lease_until=null,available_at=now(),last_error_code=null
  where (o.state<>'processing' or o.lease_until<=now())
    and (o.event_revision<>excluded.event_revision or o.action<>'request' or o.state='skipped');

  -- Former recipients get only a neutral cancellation of the original time
  -- slot, never the new class title, group, meeting link, or other attendees.
  update public.portal_class_calendar_outbox o set
    event_revision=e.revision,sequence=o.sequence+1,action='cancel',
    title='GeoKloud Academy class',starts_at=o.last_request_start,ends_at=o.last_request_end,stamp=now(),
    state='pending',attempts=0,claim_token=null,lease_until=null,available_at=now(),last_error_code=null
  from public.portal_class_calendar_events e
  where e.session_id=o.session_id and (o.action='request' or (o.action='cancel' and o.state='skipped')) and o.last_request_end>now()
    and (o.state<>'processing' or o.lease_until<=now())
    and public.portal_class_calendar_recipient_allowed(o.session_id,o.recipient_id)
    and public.portal_class_calendar_cancel_needed(o.session_id,o.recipient_id);

  -- Superseded, expired and inaccessible jobs must not be sent.
  update public.portal_class_calendar_outbox o set state='skipped',claim_token=null,lease_until=null,last_error_code='no_longer_eligible'
  from public.portal_class_calendar_events e
  where e.session_id=o.session_id and (o.state='pending' or (o.state='processing' and o.lease_until<=now()))
    and exists(select 1 from public.portal_class_calendar_config cfg where cfg.mode='live'
      or (cfg.mode='test' and cfg.test_session_id=o.session_id and cfg.test_recipient_id=o.recipient_id))
    and (
      not public.portal_class_calendar_recipient_allowed(o.session_id,o.recipient_id)
      or (o.action='request' and (o.event_revision<>e.revision or not public.portal_class_calendar_request_needed(o.session_id,o.recipient_id)))
      or (o.action='cancel' and (o.ends_at<=now() or not public.portal_class_calendar_cancel_needed(o.session_id,o.recipient_id)))
    );

  return query with picked as (
    select o.id from public.portal_class_calendar_outbox o
    where o.available_at<=now() and o.attempts<5 and (o.state='pending' or (o.state='processing' and o.lease_until<=now()))
      and public.portal_class_calendar_recipient_allowed(o.session_id,o.recipient_id)
    order by case o.action when 'cancel' then 0 else 1 end,o.available_at,o.id
    limit greatest(1,least(coalesce(p_limit,15),20)) for update skip locked
  )
  update public.portal_class_calendar_outbox o set state='processing',attempts=o.attempts+1,
    claim_token=gen_random_uuid(),lease_until=now()+interval '5 minutes',last_error_code=null
    from picked p where o.id=p.id returning o.id,o.claim_token;
end;
$$;

-- Recheck the live session revision and participant relationship immediately
-- before delivery. A previous request's times are preserved for cancellation.
create function public.get_portal_class_calendar_delivery(p_job_id uuid,p_token uuid)
returns table(job_id uuid,session_id uuid,sequence integer,action text,title text,starts_at timestamptz,ends_at timestamptz,stamp timestamptz,recipient_email text)
language plpgsql security definer set search_path='' as $$
begin
  return query with eligible as (
    select o.id from public.portal_class_calendar_outbox o join public.portal_class_calendar_events e on e.session_id=o.session_id
    where o.id=p_job_id and o.claim_token=p_token and o.state='processing' and o.lease_until>now()
      and public.portal_class_calendar_recipient_allowed(o.session_id,o.recipient_id)
      and ((o.action='request' and o.event_revision=e.revision and public.portal_class_calendar_request_needed(o.session_id,o.recipient_id))
        or (o.action='cancel' and o.ends_at>now() and public.portal_class_calendar_cancel_needed(o.session_id,o.recipient_id)))
    for update of o
  ), updated as (
    update public.portal_class_calendar_outbox o set
      last_request_start=case when o.action='request' then o.starts_at else o.last_request_start end,
      last_request_end=case when o.action='request' then o.ends_at else o.last_request_end end
    from eligible x where o.id=x.id returning o.*
  )
  select o.id,o.session_id,o.sequence,o.action,o.title,o.starts_at,o.ends_at,o.stamp,u.email::text
  from updated o join auth.users u on u.id=o.recipient_id;
end;
$$;

create function public.finish_portal_class_calendar(p_job_id uuid,p_token uuid,p_outcome text,p_error_code text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare affected integer;
begin
  if p_outcome is null or p_outcome not in ('sent','retry','skipped','failed') then raise exception 'Invalid outcome'; end if;
  update public.portal_class_calendar_outbox o set
    state=case when p_outcome='retry' then case when o.attempts<5 then 'pending' else 'failed' end else p_outcome end,
    claim_token=null,lease_until=null,
    available_at=case when p_outcome='retry' then now()+interval '5 minutes' else o.available_at end,
    last_request_start=case when o.action='cancel' and p_outcome='sent' then null else o.last_request_start end,
    last_request_end=case when o.action='cancel' and p_outcome='sent' then null else o.last_request_end end,
    last_error_code=case when p_error_code ~ '^[a-z0-9_]{1,48}$' then p_error_code end
  where o.id=p_job_id and o.claim_token=p_token and o.state='processing';
  get diagnostics affected=row_count; return affected=1;
end;
$$;

revoke all on function public.portal_track_class_calendar(),public.portal_class_calendar_scope(uuid,uuid),
  public.portal_class_calendar_recipient_allowed(uuid,uuid),public.portal_class_calendar_request_needed(uuid,uuid),
  public.portal_class_calendar_cancel_needed(uuid,uuid),public.claim_portal_class_calendar(integer),
  public.get_portal_class_calendar_delivery(uuid,uuid),public.finish_portal_class_calendar(uuid,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.claim_portal_class_calendar(integer),public.get_portal_class_calendar_delivery(uuid,uuid),
  public.finish_portal_class_calendar(uuid,uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
