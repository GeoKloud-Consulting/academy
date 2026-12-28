-- Independently opt-in Web Push. Email notification configuration is untouched.
begin;
create table public.chat_push_configuration (
  singleton boolean primary key default true check(singleton),
  mode text not null default 'disabled' check(mode in ('disabled','test','live')),
  test_recipient_id uuid,
  vapid_public_key text check(vapid_public_key ~ '^B[A-Za-z0-9_-]{86}$'),
  check(mode='disabled' or vapid_public_key is not null),
  check(mode<>'test' or test_recipient_id is not null)
);
insert into public.chat_push_configuration(singleton) values(true);

create table public.chat_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null check(p256dh ~ '^B[A-Za-z0-9_-]{86}$'),
  auth_secret text not null check(auth_secret ~ '^[A-Za-z0-9_-]{22}$'),
  vapid_public_key text not null,
  created_at timestamptz not null default now()
);
create index chat_push_subscriptions_user_idx on public.chat_push_subscriptions(user_id);
create table public.chat_push_outbox (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.chat_push_subscriptions(id) on delete cascade,
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  kind text not null check(kind in ('direct','group')),
  dedupe_key text not null,
  message_count integer not null default 1 check(message_count>0),
  created_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  state text not null default 'pending' check(state in ('pending','processing','sent','cancelled','failed')),
  attempts integer not null default 0 check(attempts>=0),
  claim_token uuid,
  lease_until timestamptz,
  last_error_code text,
  unique(subscription_id,room_id,dedupe_key)
);
create index chat_push_outbox_due_idx on public.chat_push_outbox(available_at,lease_until)
  where state in ('pending','processing');
create index chat_push_outbox_subscription_idx on public.chat_push_outbox(subscription_id);
alter table public.chat_push_configuration enable row level security;
alter table public.chat_push_subscriptions enable row level security;
alter table public.chat_push_outbox enable row level security;
revoke all on table public.chat_push_configuration,public.chat_push_subscriptions,public.chat_push_outbox
  from public,anon,authenticated,service_role;

-- Only established browser push providers. No arbitrary hosts, credentials,
-- ports, fragments, whitespace or redirect-following in the worker.
create function public.portal_push_endpoint_allowed(p_endpoint text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(length(p_endpoint) between 20 and 2048
    and p_endpoint !~ '[[:space:][:cntrl:]#]' and position(chr(92) in p_endpoint)=0
    and p_endpoint ~ '^https://(fcm[.]googleapis[.]com/(fcm/send|wp)/|updates[.]push[.]services[.]mozilla[.]com/wpush/|([a-z0-9-]+[.])*push[.]apple[.]com/|([a-z0-9-]+[.])+notify[.]windows[.]com/)[^/?#].*$',false);
$$;
revoke all on function public.portal_push_endpoint_allowed(text) from public,anon,authenticated,service_role;

create function public.portal_push_account_allowed(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles p where p.id=p_user
    and p.account_status='active' and p.must_change_password=false
    and p.role in ('administrator','mentor','mentee'));
$$;
revoke all on function public.portal_push_account_allowed(uuid) from public,anon,authenticated,service_role;

create function public.get_chat_push_configuration()
returns table(public_key text)
language sql stable security definer set search_path='' as $$
  select c.vapid_public_key from public.chat_push_configuration c
  where c.singleton and c.vapid_public_key is not null
    and public.portal_push_account_allowed(auth.uid())
    and (c.mode='live' or (c.mode='test' and c.test_recipient_id=auth.uid()));
$$;
create function public.get_chat_push_device(p_endpoint text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.chat_push_subscriptions s
    where s.user_id=auth.uid() and s.endpoint=p_endpoint);
$$;
create function public.register_chat_push_device(p_endpoint text,p_p256dh text,p_auth text,p_public_key text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_key text;
  v_rows integer;
begin
  select c.public_key into v_key from public.get_chat_push_configuration() c;
  if v_key is null or p_public_key is distinct from v_key then
    raise exception 'Push notifications are not available for this account' using errcode='42501';
  end if;
  if not public.portal_push_endpoint_allowed(p_endpoint)
    or p_p256dh is null or p_p256dh !~ '^B[A-Za-z0-9_-]{86}$'
    or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'Invalid push subscription' using errcode='22023';
  end if;
  -- Serialize this account's device limit. Never transfer a subscription
  -- between accounts, even on a shared browser.
  perform 1 from public.profiles p where p.id=auth.uid() for update;
  if not exists(select 1 from public.chat_push_subscriptions s where s.user_id=auth.uid() and s.endpoint=p_endpoint)
    and (select count(*) from public.chat_push_subscriptions s where s.user_id=auth.uid())>=10 then
    raise exception 'Device limit reached; disable an unused device first' using errcode='22023';
  end if;
  insert into public.chat_push_subscriptions as s(user_id,endpoint,p256dh,auth_secret,vapid_public_key)
  values(auth.uid(),p_endpoint,p_p256dh,p_auth,v_key)
  on conflict(endpoint) do update set p256dh=excluded.p256dh,auth_secret=excluded.auth_secret,
    vapid_public_key=excluded.vapid_public_key
  where s.user_id=auth.uid() and s.vapid_public_key=excluded.vapid_public_key;
  get diagnostics v_rows=row_count;
  if v_rows<>1 then raise exception 'Device subscription cannot be reused' using errcode='42501'; end if;
  return true;
end;
$$;
create function public.disable_chat_push_device(p_endpoint text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  -- Allow cleanup even after account deactivation; only one's own endpoint.
  if auth.uid() is null then return false; end if;
  delete from public.chat_push_subscriptions s where s.user_id=auth.uid() and s.endpoint=p_endpoint;
  return true;
end;
$$;
revoke all on function public.get_chat_push_configuration(),public.get_chat_push_device(text),
  public.register_chat_push_device(text,text,text,text),public.disable_chat_push_device(text)
  from public,anon,service_role;
grant execute on function public.get_chat_push_configuration(),public.get_chat_push_device(text),
  public.register_chat_push_device(text,text,text,text),public.disable_chat_push_device(text)
  to authenticated;

create function public.portal_push_recipient_allowed(p_subscription uuid,p_room uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.chat_push_subscriptions s cross join public.chat_push_configuration c
    where s.id=p_subscription and c.singleton and s.vapid_public_key=c.vapid_public_key
      and (c.mode='live' or (c.mode='test' and c.test_recipient_id=s.user_id))
      and public.portal_chat_room_access_for(s.user_id,p_room));
$$;
revoke all on function public.portal_push_recipient_allowed(uuid,uuid) from public,anon,authenticated,service_role;

create function public.portal_enqueue_chat_push()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_kind text; v_now timestamptz:=clock_timestamp(); v_key text; v_due timestamptz;
begin
  if not exists(select 1 from public.chat_push_configuration c where c.mode in ('test','live')) then return new; end if;
  if not public.portal_chat_room_access_for(new.sender_id,new.room_id) then return new; end if;
  select case when r.room_type in ('cohort','mentors_cohort','group') then 'group' else 'direct' end
    into v_kind from public.chat_rooms r where r.id=new.room_id;
  if v_kind is null then return new; end if;
  if v_kind='group' then
    v_due:=to_timestamp((floor(extract(epoch from v_now)/1800)+1)*1800);
    v_key:='group:'||extract(epoch from v_due)::bigint::text;
  else
    v_key:='direct:'||new.id::text; v_due:=v_now;
  end if;
  insert into public.chat_push_outbox as o(subscription_id,room_id,message_id,kind,dedupe_key,created_at,available_at)
  select s.id,new.room_id,new.id,v_kind,v_key,v_now,v_due
  from public.chat_push_subscriptions s
  where s.user_id<>new.sender_id and public.portal_push_recipient_allowed(s.id,new.room_id)
  on conflict(subscription_id,room_id,dedupe_key) do update
    set message_count=o.message_count+1,message_id=excluded.message_id
    where o.kind='group' and o.state='pending' and o.attempts=0;
  return new;
exception when others then
  raise warning 'Portal chat push queue could not enqueue a notification';
  return new;
end;
$$;
revoke all on function public.portal_enqueue_chat_push() from public,anon,authenticated,service_role;
create trigger portal_enqueue_chat_push_trigger after insert on public.chat_messages
  for each row execute function public.portal_enqueue_chat_push();

create function public.claim_chat_push_jobs(p_limit integer default 8)
returns table(job_id uuid,token uuid)
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.chat_push_configuration c where c.mode in ('test','live')) then return; end if;
  delete from public.chat_push_outbox o where o.state in ('sent','cancelled','failed') and o.created_at<clock_timestamp()-interval '7 days';
  update public.chat_push_outbox o set state='failed',claim_token=null,lease_until=null,last_error_code='expired'
    where (o.state='pending' or (o.state='processing' and o.lease_until<=clock_timestamp()))
    and (o.created_at<clock_timestamp()-interval '12 hours' or o.attempts>=5);
  return query with picked as (
    select o.id from public.chat_push_outbox o
    where o.available_at<=clock_timestamp()
      and (o.state='pending' or (o.state='processing' and o.lease_until<=clock_timestamp()))
      and o.attempts<5 and o.created_at>=clock_timestamp()-interval '12 hours'
    order by case when o.kind='direct' then 0 else 1 end,o.available_at,o.id
    limit greatest(1,least(coalesce(p_limit,8),12)) for update skip locked
  )
  update public.chat_push_outbox o set state='processing',attempts=o.attempts+1,
    claim_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '3 minutes'
    from picked where o.id=picked.id returning o.id,o.claim_token;
end;
$$;

create function public.get_chat_push_delivery(p_job_id uuid,p_token uuid)
returns table(job_id uuid,endpoint text,p256dh text,auth_secret text,vapid_public_key text,notification_kind text,message_count integer)
language sql stable security definer set search_path='' as $$
  select o.id,s.endpoint,s.p256dh,s.auth_secret,s.vapid_public_key,o.kind,o.message_count
  from public.chat_push_outbox o
  join public.chat_push_subscriptions s on s.id=o.subscription_id
  join public.chat_messages m on m.id=o.message_id and m.room_id=o.room_id
  where o.id=p_job_id and o.state='processing' and o.claim_token=p_token and o.lease_until>now()
    and o.created_at>=now()-interval '12 hours' and s.user_id<>m.sender_id
    and public.portal_push_recipient_allowed(s.id,o.room_id);
$$;

create function public.finish_chat_push_job(p_job_id uuid,p_token uuid,p_outcome text,p_error_code text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_rows integer; v_subscription uuid;
begin
  if p_outcome is null or p_outcome not in ('sent','retry','cancelled','failed','expired_subscription') then
    raise exception 'Invalid push job outcome' using errcode='22023';
  end if;
  if p_outcome='expired_subscription' then
    select o.subscription_id into v_subscription from public.chat_push_outbox o
      where o.id=p_job_id and o.state='processing' and o.claim_token=p_token for update;
    if v_subscription is null then return false; end if;
    delete from public.chat_push_subscriptions s where s.id=v_subscription;
    return found;
  end if;
  update public.chat_push_outbox o set
    state=case when p_outcome='retry' and o.attempts<5 then 'pending'
      when p_outcome='retry' then 'failed' else p_outcome end,
    claim_token=null,lease_until=null,
    available_at=case when p_outcome='retry' then clock_timestamp()+make_interval(mins=>least(15,2*o.attempts)) else o.available_at end,
    last_error_code=case when p_error_code ~ '^[a-z0-9_]{1,48}$' then p_error_code else null end
  where o.id=p_job_id and o.state='processing' and o.claim_token=p_token;
  get diagnostics v_rows=row_count;
  return v_rows=1;
end;
$$;
revoke all on function public.claim_chat_push_jobs(integer),public.get_chat_push_delivery(uuid,uuid),public.finish_chat_push_job(uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.claim_chat_push_jobs(integer),public.get_chat_push_delivery(uuid,uuid),public.finish_chat_push_job(uuid,uuid,text,text)
  to service_role;
notify pgrst,'reload schema';
commit;
