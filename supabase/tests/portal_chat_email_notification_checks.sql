-- Rollback-only checks after applying the email migration and before enabling
-- delivery. No messages or queued jobs are persisted.
begin;
do $$
declare
  sample record;
  v_direct_room uuid;
  v_group_room uuid;
  v_disabled_message uuid;
  v_direct_message uuid;
  v_group_one uuid;
  v_group_two uuid;
  v_job uuid;
  v_token uuid;
  v_total integer;
begin
  if not exists (select 1 from public.chat_email_configuration c where c.singleton and c.mode='disabled') then
    raise exception 'Run rollback tests while delivery is disabled';
  end if;
  -- Use active, confirmed-email same-cohort mentees or mentors already in the
  -- project. If none are available, the operator must test with real accounts.
  with pairs as (
    select a.cohort_id,a.mentee_id as sender_id,b.mentee_id as recipient_id,
      'mentee_peer'::text as direct_type,'cohort'::text as group_type
    from public.memberships a join public.memberships b on b.cohort_id=a.cohort_id and b.mentee_id<>a.mentee_id
    where a.status='active' and b.status='active'
    union all
    select a.cohort_id,a.mentor_id,b.mentor_id,'mentor_peer','mentors_cohort'
    from public.mentor_assignments a join public.mentor_assignments b on b.cohort_id=a.cohort_id and b.mentor_id<>a.mentor_id
  )
  select pair.* into sample from pairs pair
  join public.profiles p on p.id=pair.sender_id join public.profiles q on q.id=pair.recipient_id
  join auth.users u on u.id=pair.recipient_id
  where p.account_status='active' and q.account_status='active'
    and p.must_change_password=false and q.must_change_password=false
    and u.email is not null and u.email_confirmed_at is not null
    and public.portal_chat_scope_allowed_for(pair.sender_id,pair.direct_type,pair.cohort_id,null,
       case when pair.direct_type='mentee_peer' then least(pair.sender_id,pair.recipient_id) end,
       case when pair.direct_type='mentor_peer' then least(pair.sender_id,pair.recipient_id) end,
       case when pair.direct_type='mentee_peer' then greatest(pair.sender_id,pair.recipient_id) end,
       case when pair.direct_type='mentor_peer' then greatest(pair.sender_id,pair.recipient_id) end)
  limit 1;
  if not found then raise notice 'No eligible confirmed-email pair: run a real test once accounts are available.'; return; end if;

  perform set_config('request.jwt.claim.sub',sample.sender_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',sample.sender_id,'role','authenticated')::text,true);
  v_direct_room:=public.get_or_create_chat_room(sample.cohort_id,null,sample.recipient_id,sample.direct_type);
  v_group_room:=public.get_or_create_chat_room(sample.cohort_id,null,null,sample.group_type);

  insert into public.chat_messages(room_id,sender_id,body) values(v_direct_room,sample.sender_id,'Rollback test: delivery disabled')
    returning id into v_disabled_message;
  if exists (select 1 from public.chat_email_outbox where message_id=v_disabled_message) then
    raise exception 'Disabled notification mode queued a message';
  end if;

  -- Limit all test-mode deliveries to this single test identity (transactional).
  update public.chat_email_configuration set mode='test',test_recipient_id=sample.recipient_id where singleton;
  insert into public.chat_email_preferences(user_id,enabled) values(sample.recipient_id,true)
    on conflict(user_id) do update set enabled=true;

  insert into public.chat_messages(room_id,sender_id,body) values(v_direct_room,sample.sender_id,'Rollback test: direct notification')
    returning id into v_direct_message;
  if (select count(*) from public.chat_email_outbox o where o.message_id=v_direct_message and o.recipient_id=sample.recipient_id
        and o.kind='direct' and o.message_count=1 and o.available_at<=clock_timestamp())<>1
    or exists (select 1 from public.chat_email_outbox o where o.message_id=v_direct_message and o.recipient_id<>sample.recipient_id)
  then raise exception 'Direct notification recipient or immediate queue is incorrect'; end if;

  insert into public.chat_messages(room_id,sender_id,body) values(v_group_room,sample.sender_id,'Rollback test: group notification one')
    returning id into v_group_one;
  insert into public.chat_messages(room_id,sender_id,body) values(v_group_room,sample.sender_id,'Rollback test: group notification two')
    returning id into v_group_two;
  -- Typically one aggregated row; at the half-hour boundary the two rows
  -- belong in adjacent buckets. In both cases the total count is exactly two.
  select coalesce(sum(o.message_count),0)::integer into v_total from public.chat_email_outbox o
    where o.message_id in (v_group_one,v_group_two) and o.recipient_id=sample.recipient_id
      and o.kind='group' and o.available_at>o.created_at;
  if v_total<>2 or exists (
    select 1 from public.chat_email_outbox o where o.message_id in (v_group_one,v_group_two) and o.recipient_id<>sample.recipient_id
  ) then raise exception 'Group notification aggregation or test recipient is incorrect'; end if;

  select o.id into v_job from public.chat_email_outbox o where o.message_id=v_direct_message;
  select j.token into v_token from public.claim_chat_email_jobs(50) j where j.job_id=v_job;
  if v_token is null or not exists (
    select 1 from public.get_chat_email_delivery(v_job,v_token) d where d.notification_kind='direct' and d.message_count=1
  ) then raise exception 'Direct job could not be claimed and revalidated'; end if;
  if exists (select 1 from public.get_chat_email_delivery(v_job,gen_random_uuid())) then
    raise exception 'A wrong lease token returned delivery data';
  end if;

  -- Opt-out cancels pending and leased jobs, even after a worker has claimed one.
  perform set_config('request.jwt.claim.sub',sample.recipient_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',sample.recipient_id,'role','authenticated')::text,true);
  if public.set_chat_email_preference(false) is distinct from false
    or public.get_chat_email_preference() is distinct from false then raise exception 'Opt-out could not be saved'; end if;
  if exists (select 1 from public.get_chat_email_delivery(v_job,v_token)) then raise exception 'Opt-out did not revoke a claimed job'; end if;
  if exists (select 1 from public.chat_email_outbox o where o.message_id in (v_direct_message,v_group_one,v_group_two)
    and o.state<>'cancelled') then raise exception 'Opt-out left pending notification jobs'; end if;

  perform set_config('request.jwt.claim.sub',sample.sender_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',sample.sender_id,'role','authenticated')::text,true);
  insert into public.chat_messages(room_id,sender_id,body) values(v_direct_room,sample.sender_id,'Rollback test: opt-out')
    returning id into v_direct_message;
  if exists (select 1 from public.chat_email_outbox o where o.message_id=v_direct_message) then
    raise exception 'An opted-out recipient received a new job';
  end if;
  raise notice 'Notification queue, group summary, test mode, leases and opt-out checks passed. Rolling back.';
end;
$$;
rollback;
