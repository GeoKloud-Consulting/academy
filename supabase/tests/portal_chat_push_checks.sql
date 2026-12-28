-- Rollback-only. Run on the SQL editor before configuring push.
-- Existing email configuration is not altered; test inserts never commit.
begin;
do $$
declare
  sample record;
  v_direct uuid; v_group uuid; v_msg uuid; v_one uuid; v_two uuid;
  v_job uuid; v_token uuid; v_sub uuid;
  v_key text:='B'||repeat('A',86);
  v_endpoint text:='https://fcm.googleapis.com/fcm/send/rollback-'||gen_random_uuid()::text;
  v_sender_endpoint text:='https://fcm.googleapis.com/fcm/send/rollback-'||gen_random_uuid()::text;
begin
  if not exists(select 1 from public.chat_push_configuration c where c.singleton and c.mode='disabled')
    or exists(select 1 from public.chat_push_outbox) or exists(select 1 from public.chat_push_subscriptions)
  then raise exception 'Run this check before enabling or registering push devices'; end if;
  if has_table_privilege('authenticated','public.chat_push_subscriptions','SELECT')
    or has_table_privilege('anon','public.chat_push_outbox','SELECT')
    or has_function_privilege('authenticated','public.get_chat_push_delivery(uuid,uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.get_chat_push_delivery(uuid,uuid)','EXECUTE')
    or has_function_privilege('anon','public.register_chat_push_device(text,text,text,text)','EXECUTE')
  then raise exception 'Push privileges are unsafe'; end if;
  if public.portal_push_endpoint_allowed('https://fcm.googleapis.com.evil.test/fcm/send/x')
    or public.portal_push_endpoint_allowed('https://fcm.googleapis.com:443/fcm/send/x')
    or public.portal_push_endpoint_allowed('https://evil.test/fcm/send/x')
    or not public.portal_push_endpoint_allowed(v_endpoint)
  then raise exception 'Endpoint allowlist failed'; end if;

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
  where public.portal_push_account_allowed(pair.sender_id) and public.portal_push_account_allowed(pair.recipient_id)
    and public.portal_chat_scope_allowed_for(pair.sender_id,pair.direct_type,pair.cohort_id,null,
       case when pair.direct_type='mentee_peer' then least(pair.sender_id,pair.recipient_id) end,
       case when pair.direct_type='mentor_peer' then least(pair.sender_id,pair.recipient_id) end,
       case when pair.direct_type='mentee_peer' then greatest(pair.sender_id,pair.recipient_id) end,
       case when pair.direct_type='mentor_peer' then greatest(pair.sender_id,pair.recipient_id) end)
  limit 1;
  if not found then raise exception 'No active eligible peer pair: use real test accounts'; end if;

  perform set_config('request.jwt.claim.sub',sample.sender_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',sample.sender_id,'role','authenticated')::text,true);
  v_direct:=public.get_or_create_chat_room(sample.cohort_id,null,sample.recipient_id,sample.direct_type);
  v_group:=public.get_or_create_chat_room(sample.cohort_id,null,null,sample.group_type);
  insert into public.chat_messages(room_id,sender_id,body) values(v_direct,sample.sender_id,'Rollback push test: off') returning id into v_msg;
  if exists(select 1 from public.chat_push_outbox where message_id=v_msg) then raise exception 'Disabled push queued a job'; end if;

  update public.chat_push_configuration set mode='test',test_recipient_id=sample.recipient_id,vapid_public_key=v_key where singleton;
  if exists(select 1 from public.get_chat_push_configuration()) then raise exception 'Test mode exposes configuration to a different user'; end if;
  -- Seed another device to verify sender exclusion and test-recipient isolation.
  insert into public.chat_push_subscriptions(user_id,endpoint,p256dh,auth_secret,vapid_public_key)
    values(sample.sender_id,v_sender_endpoint,v_key,repeat('A',22),v_key);
  perform set_config('request.jwt.claim.sub',sample.recipient_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',sample.recipient_id,'role','authenticated')::text,true);
  if not public.register_chat_push_device(v_endpoint,v_key,repeat('A',22),v_key)
    or not public.get_chat_push_device(v_endpoint) then raise exception 'Device registration failed'; end if;
  select id into v_sub from public.chat_push_subscriptions where endpoint=v_endpoint;
  perform set_config('request.jwt.claim.sub',sample.sender_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',sample.sender_id,'role','authenticated')::text,true);
  if public.get_chat_push_device(v_endpoint) then raise exception 'Another user can inspect device ownership'; end if;
  perform public.disable_chat_push_device(v_endpoint);
  if not exists(select 1 from public.chat_push_subscriptions where id=v_sub) then raise exception 'Another user disabled the device'; end if;
  insert into public.chat_messages(room_id,sender_id,body) values(v_direct,sample.sender_id,'Rollback push test: direct') returning id into v_msg;
  if (select count(*) from public.chat_push_outbox where message_id=v_msg and subscription_id=v_sub and kind='direct' and available_at<=clock_timestamp())<>1
    or (select count(*) from public.chat_push_outbox where message_id=v_msg)<>1 then raise exception 'Direct queue failed'; end if;
  insert into public.chat_messages(room_id,sender_id,body) values(v_group,sample.sender_id,'Rollback push test: one') returning id into v_one;
  insert into public.chat_messages(room_id,sender_id,body) values(v_group,sample.sender_id,'Rollback push test: two') returning id into v_two;
  if (select coalesce(sum(message_count),0) from public.chat_push_outbox
      where message_id in (v_one,v_two) and subscription_id=v_sub and kind='group' and available_at>created_at)<>2
    then raise exception 'Group queue aggregation failed'; end if;
  if exists(select 1 from public.chat_push_outbox where subscription_id<>v_sub) then raise exception 'Push leaked to another recipient'; end if;
  select id into v_job from public.chat_push_outbox where message_id=v_msg;
  select token into v_token from public.claim_chat_push_jobs(8) where job_id=v_job;
  if v_token is null or not exists(select 1 from public.get_chat_push_delivery(v_job,v_token)) then
    raise exception 'Worker cannot claim and revalidate the direct job'; end if;
  update public.chat_push_configuration set mode='disabled' where singleton;
  if exists(select 1 from public.get_chat_push_delivery(v_job,v_token)) then raise exception 'Worker ignored disabled mode'; end if;
  update public.chat_push_configuration set mode='test' where singleton;
  update public.profiles set must_change_password=true where id=sample.recipient_id;
  if exists(select 1 from public.get_chat_push_delivery(v_job,v_token)) then raise exception 'Worker ignored revoked account access'; end if;
  update public.profiles set must_change_password=false where id=sample.recipient_id;
  perform set_config('request.jwt.claim.sub',sample.recipient_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',sample.recipient_id,'role','authenticated')::text,true);
  perform public.disable_chat_push_device(v_endpoint);
  if exists(select 1 from public.chat_push_subscriptions where id=v_sub)
    or exists(select 1 from public.chat_push_outbox where subscription_id=v_sub)
    then raise exception 'Opt-out failed to remove queued jobs'; end if;
  raise notice 'Push checks passed; the transaction will roll back.';
end;
$$;
rollback;
