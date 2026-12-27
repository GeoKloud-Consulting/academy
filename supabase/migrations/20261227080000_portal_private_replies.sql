-- Private replies to group messages. Apply after the role directory migration.
-- Existing rooms, messages and same-conversation replies retain their IDs.
begin;

alter table public.chat_rooms
  add column if not exists peer_mentor_id uuid references public.profiles(id) on delete cascade;

alter table public.chat_rooms drop constraint if exists chat_rooms_room_type_check;
alter table public.chat_rooms add constraint chat_rooms_room_type_check
  check (room_type in ('group','cohort','mentor','admin_support','mentors_cohort','mentor_support','mentee_peer','mentor_peer'));

alter table public.chat_rooms drop constraint if exists chat_rooms_scope_check;
alter table public.chat_rooms add constraint chat_rooms_scope_check check (
  (peer_mentor_id is null and (
  (room_type = 'group' and group_id is not null and cohort_id is not null and mentee_id is null and mentor_id is null and peer_mentee_id is null)
  or (room_type in ('cohort','mentors_cohort') and cohort_id is not null and group_id is null and mentee_id is null and mentor_id is null and peer_mentee_id is null)
  or (room_type = 'mentor' and cohort_id is not null and group_id is null and mentee_id is not null and mentor_id is not null and mentee_id <> mentor_id and peer_mentee_id is null)
  or (room_type = 'admin_support' and cohort_id is null and group_id is null and mentee_id is not null and mentor_id is null and peer_mentee_id is null)
  or (room_type = 'mentor_support' and cohort_id is null and group_id is null and mentee_id is null and mentor_id is not null and peer_mentee_id is null)
  or (room_type = 'mentee_peer' and cohort_id is not null and group_id is null and mentee_id is not null and mentor_id is null and peer_mentee_id is not null and mentee_id < peer_mentee_id)
  ))
  or (room_type='mentor_peer' and cohort_id is not null and group_id is null and mentee_id is null and peer_mentee_id is null and mentor_id is not null and peer_mentor_id is not null and mentor_id<peer_mentor_id)
);

create unique index if not exists chat_rooms_mentor_peer_unique
  on public.chat_rooms(cohort_id,mentor_id,peer_mentor_id) where room_type='mentor_peer';

-- Same-cohort mentor direct chats, with the original eligibility rules unchanged.
create or replace function public.portal_chat_scope_allowed(
  p_kind text,p_cohort uuid,p_group uuid,p_mentee uuid,p_mentor uuid,p_peer_mentee uuid,p_peer_mentor uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when p_kind='mentor_peer' then
    p_group is null and p_mentee is null and p_peer_mentee is null
    and p_mentor is not null and p_peer_mentor is not null and p_mentor<p_peer_mentor
    and exists (
      select 1 from public.profiles me
      where me.id=auth.uid() and me.role='mentor' and me.account_status='active'
        and me.must_change_password is false and me.id in (p_mentor,p_peer_mentor)
    )
    and public.portal_chat_mentor_assigned(p_mentor,p_cohort)
    and public.portal_chat_mentor_assigned(p_peer_mentor,p_cohort)
  else p_peer_mentor is null
    and public.portal_chat_scope_allowed(p_kind,p_cohort,p_group,p_mentee,p_mentor,p_peer_mentee)
  end;
$$;
revoke all on function public.portal_chat_scope_allowed(text,uuid,uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;

create or replace function public.can_access_chat_room(p_room_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.chat_rooms r where r.id=p_room_id
      and public.portal_chat_scope_allowed(r.room_type,r.cohort_id,r.group_id,r.mentee_id,r.mentor_id,r.peer_mentee_id,r.peer_mentor_id)
  );
$$;

create or replace function public.get_or_create_chat_room(
  p_cohort_id uuid default null,
  p_group_id uuid default null,
  p_peer_id uuid default null,
  p_room_type text default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_room_id uuid;
  v_cohort uuid;
  v_group uuid;
  v_mentee uuid;
  v_mentor uuid;
  v_peer_mentee uuid;
  v_peer_mentor uuid;
begin
  select p.role into v_role from public.profiles p
  where p.id=v_uid and p.account_status='active' and p.must_change_password is false;
  if v_role is null then raise exception 'An active portal account is required' using errcode='42501'; end if;

  if p_room_type in ('cohort','mentors_cohort') then
    v_cohort:=p_cohort_id;
  elsif p_room_type='group' then
    v_group:=p_group_id;
    select g.cohort_id into v_cohort from public.mentor_groups g where g.id=v_group;
    if p_cohort_id is not null and v_cohort is distinct from p_cohort_id then
      raise exception 'The selected group is not in this cohort' using errcode='22023';
    end if;
  elsif p_room_type='mentor' then
    if v_role='mentee' then v_mentee:=v_uid; v_mentor:=p_peer_id;
    elsif v_role='mentor' then v_mentor:=v_uid; v_mentee:=p_peer_id;
    else raise exception 'This is a private mentor–mentee conversation' using errcode='42501'; end if;
    -- Older clients may omit the cohort; use a permitted matching group only.
    select g.cohort_id into v_cohort from public.mentor_groups g
      join public.mentor_group_memberships gm on gm.group_id=g.id and gm.cohort_id=g.cohort_id
      where g.lead_mentor_id=v_mentor and gm.mentee_id=v_mentee
        and (p_cohort_id is null or g.cohort_id=p_cohort_id)
        and public.portal_chat_scope_allowed('mentor',g.cohort_id,null,v_mentee,v_mentor,null)
      order by g.cohort_id limit 1;
  elsif p_room_type='mentee_peer' then
    if v_role<>'mentee' or p_peer_id is null or p_peer_id=v_uid or p_cohort_id is null then
      raise exception 'Select another mentee in one of your cohorts' using errcode='22023';
    end if;
    v_cohort:=p_cohort_id;
    v_mentee:=least(v_uid,p_peer_id);
    v_peer_mentee:=greatest(v_uid,p_peer_id);
  elsif p_room_type='mentor_peer' then
    if v_role<>'mentor' or p_peer_id is null or p_peer_id=v_uid or p_cohort_id is null then
      raise exception 'Select another mentor assigned to one of your cohorts' using errcode='22023';
    end if;
    v_cohort:=p_cohort_id;
    v_mentor:=least(v_uid,p_peer_id);
    v_peer_mentor:=greatest(v_uid,p_peer_id);
  elsif p_room_type='admin_support' then
    if v_role='mentee' then v_mentee:=v_uid;
    elsif v_role='administrator' then v_mentee:=p_peer_id;
    else raise exception 'This administrator conversation is for mentees' using errcode='42501'; end if;
  elsif p_room_type='mentor_support' then
    if v_role='mentor' then v_mentor:=v_uid;
    elsif v_role='administrator' then v_mentor:=p_peer_id;
    else raise exception 'This administrator conversation is for mentors' using errcode='42501'; end if;
  else
    raise exception 'Unsupported chat room type' using errcode='22023';
  end if;

  if not public.portal_chat_scope_allowed(p_room_type,v_cohort,v_group,v_mentee,v_mentor,v_peer_mentee,v_peer_mentor) then
    raise exception 'You are not permitted to access this conversation' using errcode='42501';
  end if;

  insert into public.chat_rooms(room_type,cohort_id,group_id,mentee_id,mentor_id,peer_mentee_id,peer_mentor_id)
  values (p_room_type,v_cohort,v_group,v_mentee,v_mentor,v_peer_mentee,v_peer_mentor)
  on conflict do nothing;
  select r.id into v_room_id from public.chat_rooms r
    where r.room_type=p_room_type
      and r.cohort_id is not distinct from v_cohort
      and r.group_id is not distinct from v_group
      and r.mentee_id is not distinct from v_mentee
      and r.mentor_id is not distinct from v_mentor
      and r.peer_mentee_id is not distinct from v_peer_mentee
      and r.peer_mentor_id is not distinct from v_peer_mentor;
  if v_room_id is null or not public.can_access_chat_room(v_room_id) then
    raise exception 'Could not open a permitted chat room' using errcode='42501';
  end if;
  return v_room_id;
end;
$$;

create or replace function public.list_portal_chat_options()
returns table(
  label text, room_type text, cohort_id uuid, group_id uuid, peer_id uuid,
  pinned boolean, room_id uuid, last_body text, last_sender_id uuid, last_created_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  with me as (
    select p.id,p.role from public.profiles p
    where p.id=auth.uid() and p.account_status='active' and p.must_change_password is false
  ),
  candidates(kind,cohort_key,group_key,mentee_key,mentor_key,peer_mentee_key,peer_mentor_key,contact_key,display_label,is_pinned) as (
    select 'cohort'::text,c.id,null::uuid,null::uuid,null::uuid,null::uuid,null::uuid,null::uuid,
      'General Cohort Chat · '||c.name,true
    from me cross join public.cohorts c
    where me.role='administrator' or (me.role='mentee' and public.portal_chat_mentee_enrolled(me.id,c.id))
    union all
    select 'mentors_cohort',c.id,null,null,null,null,null,null,'Other Mentors · '||c.name,me.role='mentor'
    from me cross join public.cohorts c
    where me.role='administrator' or (me.role='mentor' and public.portal_chat_mentor_assigned(me.id,c.id))
    union all
    select 'group',g.cohort_id,g.id,null,null,null,null,null,g.name||' · '||c.name,false
    from me cross join public.mentor_groups g join public.cohorts c on c.id=g.cohort_id
    where me.role='administrator'
      or (me.role='mentor' and g.lead_mentor_id=me.id)
      or (me.role='mentee' and exists (select 1 from public.mentor_group_memberships gm
        where gm.group_id=g.id and gm.cohort_id=g.cohort_id and gm.mentee_id=me.id))
    union all
    select 'mentor',g.cohort_id,null,gm.mentee_id,g.lead_mentor_id,null,null,
      case when me.role='mentor' then gm.mentee_id else g.lead_mentor_id end,
      coalesce(nullif(trim(case when me.role='mentor' then mentee.full_name else mentor.full_name end),''),case when me.role='mentor' then 'Mentee' else 'Mentor' end)||' · '||c.name,false
    from me
    cross join public.mentor_groups g
    join public.mentor_group_memberships gm on gm.group_id=g.id and gm.cohort_id=g.cohort_id
    join public.cohorts c on c.id=g.cohort_id
    join public.profiles mentee on mentee.id=gm.mentee_id
    join public.profiles mentor on mentor.id=g.lead_mentor_id
    where (me.role='mentor' and g.lead_mentor_id=me.id)
       or (me.role='mentee' and gm.mentee_id=me.id)
    union all
    select 'mentee_peer',mine.cohort_id,null,least(me.id,peer_enrolment.mentee_id),null,greatest(me.id,peer_enrolment.mentee_id),null,peer_enrolment.mentee_id,
      coalesce(nullif(trim(p.full_name),''),'Mentee')||' · '||c.name,false
    from me
    join public.memberships mine on mine.mentee_id=me.id and mine.status='active'
    join public.memberships peer_enrolment on peer_enrolment.cohort_id=mine.cohort_id and peer_enrolment.mentee_id<>me.id and peer_enrolment.status='active'
    join public.profiles p on p.id=peer_enrolment.mentee_id
    join public.cohorts c on c.id=mine.cohort_id
    where me.role='mentee' and p.role='mentee' and p.account_status='active'
    union all
    select 'mentor_peer',mine.cohort_id,null,null,least(me.id,peer_assignment.mentor_id),null,greatest(me.id,peer_assignment.mentor_id),peer_assignment.mentor_id,
      coalesce(nullif(trim(p.full_name),''),'Mentor')||' · '||c.name,false
    from me
    join public.mentor_assignments mine on mine.mentor_id=me.id
    join public.mentor_assignments peer_assignment on peer_assignment.cohort_id=mine.cohort_id and peer_assignment.mentor_id<>me.id
    join public.profiles p on p.id=peer_assignment.mentor_id
    join public.cohorts c on c.id=mine.cohort_id
    where me.role='mentor' and p.role='mentor' and p.account_status='active'
    union all
    select 'admin_support',null,null,p.id,null,null,null,
      case when me.role='administrator' then p.id else null end,
      case when me.role='administrator' then coalesce(nullif(trim(p.full_name),''),'Mentee')||' · Mentee' else 'Administrator' end,false
    from me cross join public.profiles p
    where p.role='mentee' and p.account_status='active'
      and (me.role='administrator' or (me.role='mentee' and p.id=me.id))
    union all
    select 'mentor_support',null,null,null,p.id,null,null,
      case when me.role='administrator' then p.id else null end,
      case when me.role='administrator' then coalesce(nullif(trim(p.full_name),''),'Mentor')||' · Mentor' else 'Administrator' end,false
    from me cross join public.profiles p
    where p.role='mentor' and p.account_status='active'
      and (me.role='administrator' or (me.role='mentor' and p.id=me.id))
  ),
  allowed as (
    select distinct d.* from candidates d
    where public.portal_chat_scope_allowed(d.kind,d.cohort_key,d.group_key,d.mentee_key,d.mentor_key,d.peer_mentee_key,d.peer_mentor_key)
  )
  select d.display_label,d.kind,d.cohort_key,d.group_key,d.contact_key,d.is_pinned,r.id,
    latest.body,latest.sender_id,latest.created_at
  from allowed d
  left join public.chat_rooms r on r.room_type=d.kind
    and r.cohort_id is not distinct from d.cohort_key
    and r.group_id is not distinct from d.group_key
    and r.mentee_id is not distinct from d.mentee_key
    and r.mentor_id is not distinct from d.mentor_key
    and r.peer_mentee_id is not distinct from d.peer_mentee_key
    and r.peer_mentor_id is not distinct from d.peer_mentor_key
    and public.can_access_chat_room(r.id)
  left join lateral (
    select m.body,m.sender_id,m.created_at from public.chat_messages m
    where m.room_id=r.id order by m.created_at desc,m.id desc limit 1
  ) latest on true;
$$;

-- Resolve a group sender to exactly one permitted direct conversation. This
-- function cannot be called by clients; both discovery and send validation use it.
create or replace function public.portal_private_reply_target(p_source_room uuid,p_sender uuid)
returns table(
  room_type text,cohort_id uuid,peer_id uuid,mentee_id uuid,mentor_id uuid,
  peer_mentee_id uuid,peer_mentor_id uuid
)
language sql stable security definer set search_path = '' as $$
  with participants as (
    select r.cohort_id as source_cohort,me.id as caller_id,me.role as caller_role,
      sender.id as sender_id,sender.role as sender_role
    from public.chat_rooms r
    join public.profiles me on me.id=auth.uid()
    join public.profiles sender on sender.id=p_sender
    where r.id=p_source_room and r.room_type in ('cohort','mentors_cohort','group')
      and public.can_access_chat_room(r.id) and sender.id<>me.id
      and sender.account_status='active'
  ), kinds as (
    select p.*,case
      when caller_role='administrator' and sender_role='mentee' or caller_role='mentee' and sender_role='administrator' then 'admin_support'
      when caller_role='administrator' and sender_role='mentor' or caller_role='mentor' and sender_role='administrator' then 'mentor_support'
      when caller_role='mentor' and sender_role='mentee' or caller_role='mentee' and sender_role='mentor' then 'mentor'
      when caller_role='mentee' and sender_role='mentee' then 'mentee_peer'
      when caller_role='mentor' and sender_role='mentor' then 'mentor_peer'
      else null end as kind
    from participants p
  ), destinations as (
    select k.kind,
      case when k.kind in ('mentor','mentee_peer','mentor_peer') then k.source_cohort end as cohort_key,
      case when k.sender_role<>'administrator' then k.sender_id end as contact_key,
      case when k.kind='mentee_peer' then least(k.caller_id,k.sender_id)
           when k.kind in ('mentor','admin_support') then
             case when k.caller_role='mentee' then k.caller_id else k.sender_id end end as mentee_key,
      case when k.kind='mentor_peer' then least(k.caller_id,k.sender_id)
           when k.kind in ('mentor','mentor_support') then
             case when k.caller_role='mentor' then k.caller_id else k.sender_id end end as mentor_key,
      case when k.kind='mentee_peer' then greatest(k.caller_id,k.sender_id) end as peer_mentee_key,
      case when k.kind='mentor_peer' then greatest(k.caller_id,k.sender_id) end as peer_mentor_key
    from kinds k where k.kind is not null
  )
  select d.kind,d.cohort_key,d.contact_key,d.mentee_key,d.mentor_key,d.peer_mentee_key,d.peer_mentor_key
  from destinations d
  where public.portal_chat_scope_allowed(
    d.kind,d.cohort_key,null,d.mentee_key,d.mentor_key,d.peer_mentee_key,d.peer_mentor_key
  );
$$;
revoke all on function public.portal_private_reply_target(uuid,uuid) from public,anon,authenticated;

-- Only group senders with an authorized direct chat get the private-reply action.
create or replace function public.list_chat_private_reply_senders(p_room_id uuid)
returns table(sender_id uuid)
language sql stable security definer set search_path = '' as $$
  select participant.sender_id
  from (
    select distinct m.sender_id from public.chat_messages m
    where m.room_id=p_room_id and public.can_access_chat_room(p_room_id)
  ) participant
  cross join lateral public.portal_private_reply_target(p_room_id,participant.sender_id) destination;
$$;

-- Resolve the original message on the server and use the existing validated
-- room creator. It cannot be redirected by supplying an arbitrary peer.
create or replace function public.get_or_create_private_reply_room(p_message_id uuid)
returns table(
  label text, room_type text, cohort_id uuid, group_id uuid, peer_id uuid,
  pinned boolean, room_id uuid, last_body text, last_sender_id uuid,last_created_at timestamptz
)
language plpgsql security definer set search_path = '' as $$
declare
  target record;
  v_room uuid;
begin
  select t.* into target
  from public.chat_messages m
  cross join lateral public.portal_private_reply_target(m.room_id,m.sender_id) t
  where m.id=p_message_id;
  if not found then
    raise exception 'A private reply is not available for this message' using errcode='42501';
  end if;
  v_room:=public.get_or_create_chat_room(target.cohort_id,null,target.peer_id,target.room_type);
  return query select d.* from public.list_portal_chat_options() d where d.room_id=v_room;
  if not found then raise exception 'Could not open the private conversation' using errcode='42501'; end if;
end;
$$;

-- Reject forged cross-room references. Same-room replies work as before.
-- Cross-room replies must originate in a readable group and be addressed to the
-- exact sender's authorized direct room (including the shared admin-support inbox).
create or replace function public.portal_validate_chat_reply()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_source_room uuid;
  v_source_sender uuid;
begin
  if new.reply_to_message_id is null then return new; end if;
  select m.room_id,m.sender_id into v_source_room,v_source_sender
  from public.chat_messages m where m.id=new.reply_to_message_id;
  if not found then raise exception 'Original message is no longer available' using errcode='42501'; end if;
  if v_source_room=new.room_id then return new; end if;
  if new.sender_id is distinct from auth.uid() or not exists (
    select 1 from public.portal_private_reply_target(v_source_room,v_source_sender) t
    join public.chat_rooms r on r.id=new.room_id and r.room_type=t.room_type
      and r.cohort_id is not distinct from t.cohort_id and r.group_id is null
      and r.mentee_id is not distinct from t.mentee_id
      and r.mentor_id is not distinct from t.mentor_id
      and r.peer_mentee_id is not distinct from t.peer_mentee_id
      and r.peer_mentor_id is not distinct from t.peer_mentor_id
    where public.can_access_chat_room(r.id)
  ) then
    raise exception 'Private replies are allowed only in the authorized direct conversation' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.portal_validate_chat_reply() from public,anon,authenticated;
drop trigger if exists portal_validate_chat_reply_trigger on public.chat_messages;
create trigger portal_validate_chat_reply_trigger
  before insert or update of reply_to_message_id,room_id,sender_id on public.chat_messages
  for each row execute function public.portal_validate_chat_reply();

-- Quotes are fetched only for messages in the current readable conversation,
-- and only if the viewer still has permission to see the original message.
create or replace function public.get_chat_reply_quotes(p_room_id uuid,p_message_ids uuid[])
returns table(
  message_id uuid,source_message_id uuid,sender_id uuid,sender_name text,
  body text,is_private_reply boolean
)
language sql stable security definer set search_path = '' as $$
  select reply.id,source.id,source.sender_id,
    coalesce(nullif(trim(p.full_name),''),'Member'),left(source.body,220),
    source.room_id<>reply.room_id
  from public.chat_messages reply
  join public.chat_messages source on source.id=reply.reply_to_message_id
  join public.profiles p on p.id=source.sender_id
  where reply.room_id=p_room_id and reply.id=any(p_message_ids)
    and public.can_access_chat_room(reply.room_id) and public.can_access_chat_room(source.room_id);
$$;
revoke all on function public.list_chat_private_reply_senders(uuid) from public,anon;
grant execute on function public.list_chat_private_reply_senders(uuid) to authenticated;
revoke all on function public.get_or_create_private_reply_room(uuid) from public,anon;
grant execute on function public.get_or_create_private_reply_room(uuid) to authenticated;
revoke all on function public.get_chat_reply_quotes(uuid,uuid[]) from public,anon;
grant execute on function public.get_chat_reply_quotes(uuid,uuid[]) to authenticated;

notify pgrst,'reload schema';
commit;
