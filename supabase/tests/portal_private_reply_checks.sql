-- Run after both the role-directory and private-replies migrations.
-- Existing active same-cohort pairs are used for rollback-only test messages.
begin;
do $$
declare
  sample record;
  v_source_room uuid;
  v_source_message uuid;
  v_direct_room uuid;
  v_wrong_room uuid;
  v_reply uuid;
  v_admin uuid;
  v_checked integer:=0;
begin
  select p.id into v_admin from public.profiles p
    where p.role='administrator' and p.account_status='active' and p.must_change_password=false limit 1;
  for sample in
    with mentee_pair as (
      select a.cohort_id,a.mentee_id as sender_id,b.mentee_id as replier_id,
        'cohort'::text as group_type,'mentee_peer'::text as direct_type,'admin_support'::text as wrong_type
      from public.memberships a join public.memberships b
        on b.cohort_id=a.cohort_id and b.mentee_id>a.mentee_id
      join public.profiles p on p.id=a.mentee_id join public.profiles q on q.id=b.mentee_id
      where a.status='active' and b.status='active' and p.role='mentee' and q.role='mentee'
        and p.account_status='active' and q.account_status='active'
        and p.must_change_password=false and q.must_change_password=false
      order by a.cohort_id,a.mentee_id,b.mentee_id limit 1
    ), mentor_pair as (
      select a.cohort_id,a.mentor_id as sender_id,b.mentor_id as replier_id,
        'mentors_cohort'::text as group_type,'mentor_peer'::text as direct_type,'mentor_support'::text as wrong_type
      from public.mentor_assignments a join public.mentor_assignments b
        on b.cohort_id=a.cohort_id and b.mentor_id>a.mentor_id
      join public.profiles p on p.id=a.mentor_id join public.profiles q on q.id=b.mentor_id
      where p.role='mentor' and q.role='mentor'
        and p.account_status='active' and q.account_status='active'
        and p.must_change_password=false and q.must_change_password=false
      order by a.cohort_id,a.mentor_id,b.mentor_id limit 1
    )
    select * from mentee_pair union all select * from mentor_pair
  loop
    perform set_config('request.jwt.claim.sub',sample.sender_id::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',sample.sender_id,'role','authenticated')::text,true);
    if auth.uid() is distinct from sample.sender_id then raise exception 'Caller simulation failed'; end if;
    v_source_room:=public.get_or_create_chat_room(sample.cohort_id,null,null,sample.group_type);
    insert into public.chat_messages(room_id,sender_id,body)
      values(v_source_room,sample.sender_id,'Rollback test: original group question') returning id into v_source_message;

    perform set_config('request.jwt.claim.sub',sample.replier_id::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',sample.replier_id,'role','authenticated')::text,true);
    if not exists (select 1 from public.list_chat_private_reply_senders(v_source_room) s where s.sender_id=sample.sender_id)
      then raise exception 'Allowed group sender is missing'; end if;
    select d.room_id into v_direct_room
      from public.get_or_create_private_reply_room(v_source_message) d where d.room_type=sample.direct_type;
    if v_direct_room is null or v_direct_room=v_source_room
      or v_direct_room is distinct from public.get_or_create_chat_room(sample.cohort_id,null,sample.sender_id,sample.direct_type)
      then raise exception 'Private reply did not reuse the authorized direct room'; end if;

    insert into public.chat_messages(room_id,sender_id,body,reply_to_message_id)
      values(v_direct_room,sample.replier_id,'Rollback test: private answer',v_source_message) returning id into v_reply;
    if not exists (
      select 1 from public.get_chat_reply_quotes(v_direct_room,array[v_reply]) q
      where q.source_message_id=v_source_message and q.is_private_reply
    ) then raise exception 'Private quote is missing'; end if;

    -- A valid group message must not be attached to an unrelated direct chat.
    v_wrong_room:=public.get_or_create_chat_room(null,null,null,sample.wrong_type);
    begin
      insert into public.chat_messages(room_id,sender_id,body,reply_to_message_id)
        values(v_wrong_room,sample.replier_id,'Rollback test: invalid destination',v_source_message);
      raise exception 'Forged cross-room reply was accepted';
    exception when insufficient_privilege then null;
    end;

    -- The original sender can read the reply and see the quote in the same DM.
    perform set_config('request.jwt.claim.sub',sample.sender_id::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',sample.sender_id,'role','authenticated')::text,true);
    if not public.can_access_chat_room(v_direct_room) or not exists (
      select 1 from public.get_chat_reply_quotes(v_direct_room,array[v_reply]) q where q.source_message_id=v_source_message
    ) then raise exception 'Original sender cannot view the private reply'; end if;

    -- Even an administrator who can read the source group cannot read a peer DM.
    if v_admin is not null then
      perform set_config('request.jwt.claim.sub',v_admin::text,true);
      perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
      if public.can_access_chat_room(v_direct_room) or exists (
        select 1 from public.get_chat_reply_quotes(v_direct_room,array[v_reply])
      ) then raise exception 'Private conversation leaked to administrator'; end if;
    end if;
    v_checked:=v_checked+1;
  end loop;
  raise notice 'Private reply checks passed for % eligible cohort pair types. All test changes will roll back.',v_checked;
  if v_checked=0 then raise notice 'No eligible active pair found; please test using actual mentor and mentee accounts.'; end if;
end;
$$;
rollback;
