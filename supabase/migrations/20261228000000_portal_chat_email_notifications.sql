-- GeoKloud Academy chat email notifications. Disabled by default; no messages
-- generate email until an operator explicitly enables test or live mode.
begin;

-- Explicit actor version of the existing authorization rule. Both RLS and
-- notification eligibility use it; no JWT impersonation or broadened access.
create or replace function public.portal_chat_scope_allowed_for(
  p_user_id uuid,p_kind text,p_cohort uuid,p_group uuid,p_mentee uuid,p_mentor uuid,p_peer_mentee uuid,p_peer_mentor uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles me
    where me.id=p_user_id and me.account_status='active' and me.must_change_password is false
      and (
        (p_kind='mentor_peer' and p_group is null and p_mentee is null and p_peer_mentee is null
          and p_mentor is not null and p_peer_mentor is not null and p_mentor<p_peer_mentor
          and me.role='mentor' and me.id in (p_mentor,p_peer_mentor)
          and public.portal_chat_mentor_assigned(p_mentor,p_cohort)
          and public.portal_chat_mentor_assigned(p_peer_mentor,p_cohort))
        or (p_peer_mentor is null and (
        (p_kind='cohort' and p_cohort is not null
          and (me.role='administrator' or
            (me.role='mentee' and public.portal_chat_mentee_enrolled(me.id,p_cohort))))
        or
        (p_kind='mentors_cohort' and p_cohort is not null
          and (me.role='administrator' or
            (me.role='mentor' and public.portal_chat_mentor_assigned(me.id,p_cohort))))
        or
        (p_kind='group' and exists (
          select 1 from public.mentor_groups g
          where g.id=p_group and g.cohort_id=p_cohort
            and (
              me.role='administrator'
              or (me.role='mentor' and g.lead_mentor_id=me.id
                and public.portal_chat_mentor_assigned(me.id,g.cohort_id))
              or (me.role='mentee' and public.portal_chat_mentee_enrolled(me.id,g.cohort_id)
                and exists (select 1 from public.mentor_group_memberships gm
                  where gm.group_id=g.id and gm.cohort_id=g.cohort_id and gm.mentee_id=me.id))
            )
        ))
        or
        (p_kind='mentor' and (
          (me.role='mentor' and me.id=p_mentor) or (me.role='mentee' and me.id=p_mentee)
        ) and public.portal_chat_mentor_assigned(p_mentor,p_cohort)
          and public.portal_chat_mentee_enrolled(p_mentee,p_cohort)
          and exists (
            select 1 from public.mentor_groups g
            join public.mentor_group_memberships gm on gm.group_id=g.id and gm.cohort_id=g.cohort_id
            where g.cohort_id=p_cohort and g.lead_mentor_id=p_mentor and gm.mentee_id=p_mentee
          ))
        or
        (p_kind='mentee_peer' and me.role='mentee' and me.id in (p_mentee,p_peer_mentee)
          and p_mentee < p_peer_mentee
          and public.portal_chat_mentee_enrolled(p_mentee,p_cohort)
          and public.portal_chat_mentee_enrolled(p_peer_mentee,p_cohort))
        or
        (p_kind='admin_support' and (me.role='administrator' or (me.role='mentee' and me.id=p_mentee))
          and exists (select 1 from public.profiles p where p.id=p_mentee and p.role='mentee' and p.account_status='active'))
        or
        (p_kind='mentor_support' and (me.role='administrator' or (me.role='mentor' and me.id=p_mentor))
          and exists (select 1 from public.profiles p where p.id=p_mentor and p.role='mentor' and p.account_status='active'))
        ))
      )
  );
$$;


revoke all on function public.portal_chat_scope_allowed_for(uuid,text,uuid,uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.portal_chat_scope_allowed(
  p_kind text,p_cohort uuid,p_group uuid,p_mentee uuid,p_mentor uuid,p_peer_mentee uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.portal_chat_scope_allowed_for(auth.uid(),p_kind,p_cohort,p_group,p_mentee,p_mentor,p_peer_mentee,null);
$$;

create or replace function public.portal_chat_scope_allowed(
  p_kind text,p_cohort uuid,p_group uuid,p_mentee uuid,p_mentor uuid,p_peer_mentee uuid,p_peer_mentor uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.portal_chat_scope_allowed_for(auth.uid(),p_kind,p_cohort,p_group,p_mentee,p_mentor,p_peer_mentee,p_peer_mentor);
$$;

revoke all on function public.portal_chat_scope_allowed(text,uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.portal_chat_scope_allowed(text,uuid,uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.portal_chat_room_access_for(p_user_id uuid,p_room_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.chat_rooms r where r.id=p_room_id
      and public.portal_chat_scope_allowed_for(p_user_id,r.room_type,r.cohort_id,r.group_id,r.mentee_id,r.mentor_id,r.peer_mentee_id,r.peer_mentor_id)
  );
$$;
revoke all on function public.portal_chat_room_access_for(uuid,uuid) from public,anon,authenticated,service_role;

-- Existing can_access_chat_room calls the seven-argument wrapper above.
-- The role directory and private-reply authorization signatures remain intact.

-- Configuration is locked to the database operator. A deleted test account
-- leaves test mode unable to deliver; it can never silently become live mode.
create table if not exists public.chat_email_configuration (
  singleton boolean primary key default true check (singleton),
  mode text not null default 'disabled' check (mode in ('disabled','test','live')),
  test_recipient_id uuid,
  check (mode<>'test' or test_recipient_id is not null)
);
insert into public.chat_email_configuration(singleton,mode)
values (true,'disabled') on conflict (singleton) do nothing;

create table if not exists public.chat_email_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

-- Only metadata is queued. Message bodies are never copied into email jobs.
-- Direct jobs have one row per message/recipient. Group jobs are coalesced by
-- room + recipient + half-hour bucket.
create table if not exists public.chat_email_outbox (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  kind text not null check (kind in ('direct','group')),
  dedupe_key text not null,
  message_count integer not null default 1 check (message_count>0),
  created_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  state text not null default 'pending' check (state in ('pending','processing','sent','cancelled','failed')),
  attempts integer not null default 0 check (attempts>=0),
  claim_token uuid,
  lease_until timestamptz,
  sent_at timestamptz,
  last_error_code text,
  unique(recipient_id,room_id,dedupe_key)
);
create index if not exists chat_email_outbox_due_idx on public.chat_email_outbox(available_at,lease_until)
  where state in ('pending','processing');
create index if not exists chat_email_outbox_recipient_idx on public.chat_email_outbox(recipient_id)
  where state in ('pending','processing');

alter table public.chat_email_configuration enable row level security;
alter table public.chat_email_preferences enable row level security;
alter table public.chat_email_outbox enable row level security;
revoke all on table public.chat_email_configuration,public.chat_email_preferences,public.chat_email_outbox
  from public,anon,authenticated,service_role;

-- A user can read/change only their own preference through these RPCs.
create or replace function public.get_chat_email_preference()
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles p where p.id=auth.uid() and p.account_status='active'
    and p.must_change_password is false and p.role in ('administrator','mentor','mentee')) then
    raise exception 'An active portal account is required' using errcode='42501';
  end if;
  return coalesce((select p.enabled from public.chat_email_preferences p where p.user_id=auth.uid()),true);
end;
$$;

create or replace function public.set_chat_email_preference(p_enabled boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform public.get_chat_email_preference();
  if p_enabled is null then raise exception 'Choose a notification preference' using errcode='22023'; end if;
  insert into public.chat_email_preferences(user_id,enabled,updated_at)
  values(auth.uid(),p_enabled,clock_timestamp())
  on conflict(user_id) do update set enabled=excluded.enabled,updated_at=excluded.updated_at;
  if not p_enabled then
    update public.chat_email_outbox o set state='cancelled',claim_token=null,lease_until=null,last_error_code='opted_out'
    where o.recipient_id=auth.uid() and o.state in ('pending','processing');
  end if;
  return p_enabled;
end;
$$;
revoke all on function public.get_chat_email_preference() from public,anon,service_role;
revoke all on function public.set_chat_email_preference(boolean) from public,anon,service_role;
grant execute on function public.get_chat_email_preference() to authenticated;
grant execute on function public.set_chat_email_preference(boolean) to authenticated;

-- At enqueue AND just before delivery, require the same room permission,
-- active account, confirmed auth email, enabled preference and operator mode.
create or replace function public.portal_chat_email_recipient_allowed(p_recipient uuid,p_room uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.chat_email_configuration c
    join auth.users u on u.id=p_recipient
    where c.singleton
      and (c.mode='live' or (c.mode='test' and c.test_recipient_id=p_recipient))
      and u.email is not null and trim(u.email)<>''
      and u.email_confirmed_at is not null
      and public.portal_chat_room_access_for(p_recipient,p_room)
      and coalesce((select p.enabled from public.chat_email_preferences p where p.user_id=p_recipient),true)
  );
$$;
revoke all on function public.portal_chat_email_recipient_allowed(uuid,uuid) from public,anon,authenticated,service_role;

-- Candidate generation follows the exact room membership relationships; the
-- common access check above independently filters every candidate.
create or replace function public.portal_chat_email_recipients(p_room uuid,p_sender uuid)
returns table(recipient_id uuid)
language sql stable security definer set search_path = '' as $$
  with r as (select * from public.chat_rooms where id=p_room),
  candidates(person_id) as (
    select r.mentee_id from r where r.mentee_id is not null
    union select r.mentor_id from r where r.mentor_id is not null
    union select r.peer_mentee_id from r where r.peer_mentee_id is not null
    union select r.peer_mentor_id from r where r.peer_mentor_id is not null
    union select g.lead_mentor_id from r join public.mentor_groups g on g.id=r.group_id where r.room_type='group'
    union select gm.mentee_id from r join public.mentor_group_memberships gm
      on gm.group_id=r.group_id and gm.cohort_id=r.cohort_id where r.room_type='group'
    union select m.mentee_id from r join public.memberships m on m.cohort_id=r.cohort_id
      where r.room_type='cohort' and m.status='active'
    union select a.mentor_id from r join public.mentor_assignments a on a.cohort_id=r.cohort_id
      where r.room_type='mentors_cohort'
    union select p.id from r cross join public.profiles p
      where p.role='administrator' and r.room_type in ('cohort','mentors_cohort','group','admin_support','mentor_support')
  )
  select c.person_id from candidates c
  where c.person_id is not null and c.person_id<>p_sender
    and public.portal_chat_email_recipient_allowed(c.person_id,p_room);
$$;
revoke all on function public.portal_chat_email_recipients(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.portal_enqueue_chat_email()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_kind text;
  v_now timestamptz:=clock_timestamp();
  v_bucket timestamptz;
  v_key text;
  v_due timestamptz;
begin
  if not exists (select 1 from public.chat_email_configuration c where c.singleton and c.mode in ('test','live')) then
    return new;
  end if;
  if not public.portal_chat_room_access_for(new.sender_id,new.room_id) then return new; end if;
  select case when r.room_type in ('cohort','mentors_cohort','group') then 'group' else 'direct' end
    into v_kind from public.chat_rooms r where r.id=new.room_id;
  if v_kind is null then return new; end if;
  if v_kind='group' then
    v_bucket:=to_timestamp(floor(extract(epoch from v_now)/1800)*1800);
    v_key:='group:'||extract(epoch from v_bucket)::bigint::text;
    v_due:=v_bucket+interval '30 minutes';
  else
    v_key:='direct:'||new.id::text;
    v_due:=v_now;
  end if;
  insert into public.chat_email_outbox as q
    (recipient_id,room_id,message_id,kind,dedupe_key,message_count,created_at,available_at)
  select rec.recipient_id,new.room_id,new.id,v_kind,v_key,1,v_now,v_due
  from public.portal_chat_email_recipients(new.room_id,new.sender_id) rec
  on conflict(recipient_id,room_id,dedupe_key) do update
    set message_count=q.message_count+1,message_id=excluded.message_id
    where q.kind='group' and q.state='pending' and q.attempts=0;
  return new;
exception when others then
  -- Chat remains functional even if the optional notification queue has an
  -- error. Do not include message contents, addresses or SQL error details.
  raise warning 'Portal chat email queue could not enqueue a notification';
  return new;
end;
$$;
revoke all on function public.portal_enqueue_chat_email() from public,anon,authenticated,service_role;
drop trigger if exists portal_enqueue_chat_email_trigger on public.chat_messages;
create trigger portal_enqueue_chat_email_trigger after insert on public.chat_messages
  for each row execute function public.portal_enqueue_chat_email();

-- The worker claims bounded batches with leases. Failed or lost invocations
-- can retry; the provider idempotency key is stable for the entire job.
create or replace function public.claim_chat_email_jobs(p_limit integer default 20)
returns table(job_id uuid,token uuid)
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.chat_email_configuration c where c.singleton and c.mode in ('test','live')) then
    return;
  end if;

  delete from public.chat_email_outbox o where o.state in ('sent','cancelled','failed') and o.created_at<clock_timestamp()-interval '7 days';

  update public.chat_email_outbox o
    set state='failed',claim_token=null,lease_until=null,last_error_code='expired'
    where (o.state='pending' or (o.state='processing' and o.lease_until<=clock_timestamp()))
      and (o.created_at<clock_timestamp()-interval '12 hours' or o.attempts>=5);

  return query with picked as (
    select o.id from public.chat_email_outbox o
    where o.available_at<=clock_timestamp()
      and (o.state='pending' or (o.state='processing' and o.lease_until<=clock_timestamp()))
      and o.attempts<5 and o.created_at>=clock_timestamp()-interval '12 hours'
    order by case when o.kind='direct' then 0 else 1 end,o.available_at,o.id
    limit greatest(1,least(coalesce(p_limit,20),50))
    for update skip locked
  )
  update public.chat_email_outbox o set state='processing',attempts=o.attempts+1,
    claim_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '5 minutes',last_error_code=null
    from picked
    where o.id=picked.id
    returning o.id,o.claim_token;
end;
$$;

-- Return no row when a claimed job is no longer authorized. No message body,
-- reply content, or other recipient address is returned.
create or replace function public.get_chat_email_delivery(p_job_id uuid,p_token uuid)
returns table(job_id uuid,recipient_email text,recipient_name text,sender_name text,
  conversation_name text,notification_kind text,message_count integer)
language sql stable security definer set search_path = '' as $$
  select o.id,u.email::text,coalesce(nullif(trim(p.full_name),''),'Academy member'),
    coalesce(nullif(trim(sender.full_name),''),'an Academy member'),
    case
      when r.room_type='cohort' then 'General Cohort Chat · '||c.name
      when r.room_type='mentors_cohort' then 'Other Mentors · '||c.name
      when r.room_type='group' then coalesce(g.name,'Mentor group')||' · '||c.name
      else 'Direct conversation'
    end,o.kind,o.message_count
  from public.chat_email_outbox o
  join public.chat_rooms r on r.id=o.room_id
  join public.chat_messages m on m.id=o.message_id and m.room_id=r.id
  join public.profiles p on p.id=o.recipient_id
  join public.profiles sender on sender.id=m.sender_id
  join auth.users u on u.id=o.recipient_id
  left join public.cohorts c on c.id=r.cohort_id
  left join public.mentor_groups g on g.id=r.group_id
  where o.id=p_job_id and o.state='processing' and o.claim_token=p_token and o.lease_until>now()
    and o.created_at>=now()-interval '12 hours' and o.recipient_id<>m.sender_id
    and public.portal_chat_email_recipient_allowed(o.recipient_id,o.room_id);
$$;

create or replace function public.finish_chat_email_job(p_job_id uuid,p_token uuid,p_outcome text,p_error_code text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_rows integer;
begin
  if p_outcome is null or p_outcome not in ('sent','retry','cancelled','failed') then
    raise exception 'Invalid email job outcome' using errcode='22023';
  end if;
  update public.chat_email_outbox o set
    state=case when p_outcome='retry' and o.attempts<5 then 'pending'
      when p_outcome='retry' then 'failed' else p_outcome end,
    claim_token=null,lease_until=null,
    sent_at=case when p_outcome='sent' then clock_timestamp() else o.sent_at end,
    available_at=case when p_outcome='retry' then clock_timestamp()+make_interval(mins=>least(15,2*o.attempts)) else o.available_at end,
    last_error_code=case when p_error_code ~ '^[a-z0-9_]{1,48}$' then p_error_code else null end
  where o.id=p_job_id and o.state='processing' and o.claim_token=p_token;
  get diagnostics v_rows=row_count;
  return v_rows=1;
end;
$$;

revoke all on function public.claim_chat_email_jobs(integer) from public,anon,authenticated;
revoke all on function public.get_chat_email_delivery(uuid,uuid) from public,anon,authenticated;
revoke all on function public.finish_chat_email_job(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.claim_chat_email_jobs(integer) to service_role;
grant execute on function public.get_chat_email_delivery(uuid,uuid) to service_role;
grant execute on function public.finish_chat_email_job(uuid,uuid,text,text) to service_role;

notify pgrst,'reload schema';
commit;
