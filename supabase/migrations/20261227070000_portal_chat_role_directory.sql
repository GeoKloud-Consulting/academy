-- Scope all chat access and discovery to the caller's current assignments.
-- Existing room IDs, messages, pins, stars and replies are preserved.
begin;

alter table public.chat_rooms
  add column if not exists peer_mentee_id uuid references public.profiles(id) on delete cascade;

alter table public.chat_rooms drop constraint if exists chat_rooms_room_type_check;
alter table public.chat_rooms add constraint chat_rooms_room_type_check
  check (room_type in ('group','cohort','mentor','admin_support','mentors_cohort','mentor_support','mentee_peer'));

alter table public.chat_rooms drop constraint if exists chat_rooms_scope_check;
alter table public.chat_rooms add constraint chat_rooms_scope_check check (
  (room_type = 'group' and group_id is not null and cohort_id is not null and mentee_id is null and mentor_id is null and peer_mentee_id is null)
  or (room_type in ('cohort','mentors_cohort') and cohort_id is not null and group_id is null and mentee_id is null and mentor_id is null and peer_mentee_id is null)
  or (room_type = 'mentor' and cohort_id is not null and group_id is null and mentee_id is not null and mentor_id is not null and mentee_id <> mentor_id and peer_mentee_id is null)
  or (room_type = 'admin_support' and cohort_id is null and group_id is null and mentee_id is not null and mentor_id is null and peer_mentee_id is null)
  or (room_type = 'mentor_support' and cohort_id is null and group_id is null and mentee_id is null and mentor_id is not null and peer_mentee_id is null)
  or (room_type = 'mentee_peer' and cohort_id is not null and group_id is null and mentee_id is not null and mentor_id is null and peer_mentee_id is not null and mentee_id < peer_mentee_id)
);

create unique index if not exists chat_rooms_mentor_support_unique
  on public.chat_rooms(mentor_id) where room_type = 'mentor_support';
create unique index if not exists chat_rooms_mentee_peer_unique
  on public.chat_rooms(cohort_id, mentee_id, peer_mentee_id) where room_type = 'mentee_peer';

-- Internal eligibility checks: a group alone is not an extra cohort assignment.
create or replace function public.portal_chat_mentee_enrolled(p_mentee uuid,p_cohort uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m join public.profiles p on p.id=m.mentee_id
    where m.mentee_id=p_mentee and m.cohort_id=p_cohort and m.status='active'
      and p.role='mentee' and p.account_status='active'
  );
$$;

create or replace function public.portal_chat_mentor_assigned(p_mentor uuid,p_cohort uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.mentor_assignments a join public.profiles p on p.id=a.mentor_id
    where a.mentor_id=p_mentor and a.cohort_id=p_cohort
      and p.role='mentor' and p.account_status='active'
  );
$$;

-- Internal common authorization rule used by the directory, existing-room RLS,
-- and the room creation RPC. Administrators do not join other people's DMs.
create or replace function public.portal_chat_scope_allowed(
  p_kind text,p_cohort uuid,p_group uuid,p_mentee uuid,p_mentor uuid,p_peer_mentee uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles me
    where me.id=auth.uid() and me.account_status='active' and me.must_change_password is false
      and (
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
      )
  );
$$;

revoke all on function public.portal_chat_mentee_enrolled(uuid,uuid) from public,anon,authenticated;
revoke all on function public.portal_chat_mentor_assigned(uuid,uuid) from public,anon,authenticated;
revoke all on function public.portal_chat_scope_allowed(text,uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;

-- Existing messages, pins, stars and sender-name policies call this function.
create or replace function public.can_access_chat_room(p_room_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.chat_rooms r where r.id=p_room_id
      and public.portal_chat_scope_allowed(r.room_type,r.cohort_id,r.group_id,r.mentee_id,r.mentor_id,r.peer_mentee_id)
  );
$$;

-- Keep a restrictive guard as well, so another permissive policy cannot widen
-- room/message SELECT access or authorize an out-of-scope message INSERT.
drop policy if exists portal_chat_rooms_scope_guard on public.chat_rooms;
create policy portal_chat_rooms_scope_guard on public.chat_rooms
  as restrictive for select to authenticated using (public.can_access_chat_room(id));
drop policy if exists portal_chat_messages_scope_guard on public.chat_messages;
create policy portal_chat_messages_scope_guard on public.chat_messages
  as restrictive for select to authenticated using (public.can_access_chat_room(room_id));
drop policy if exists portal_chat_messages_send_guard on public.chat_messages;
create policy portal_chat_messages_send_guard on public.chat_messages
  as restrictive for insert to authenticated
  with check (sender_id=auth.uid() and public.can_access_chat_room(room_id));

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

  if not public.portal_chat_scope_allowed(p_room_type,v_cohort,v_group,v_mentee,v_mentor,v_peer_mentee) then
    raise exception 'You are not permitted to access this conversation' using errcode='42501';
  end if;

  insert into public.chat_rooms(room_type,cohort_id,group_id,mentee_id,mentor_id,peer_mentee_id)
  values (p_room_type,v_cohort,v_group,v_mentee,v_mentor,v_peer_mentee)
  on conflict do nothing;
  select r.id into v_room_id from public.chat_rooms r
    where r.room_type=p_room_type
      and r.cohort_id is not distinct from v_cohort
      and r.group_id is not distinct from v_group
      and r.mentee_id is not distinct from v_mentee
      and r.mentor_id is not distinct from v_mentor
      and r.peer_mentee_id is not distinct from v_peer_mentee;
  if v_room_id is null or not public.can_access_chat_room(v_room_id) then
    raise exception 'Could not open a permitted chat room' using errcode='42501';
  end if;
  return v_room_id;
end;
$$;

-- Directory and latest-message preview are constructed server-side, avoiding
-- broad profile lookups and never deriving authority from names or UI filters.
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
  candidates(kind,cohort_key,group_key,mentee_key,mentor_key,peer_mentee_key,contact_key,display_label,is_pinned) as (
    select 'cohort'::text,c.id,null::uuid,null::uuid,null::uuid,null::uuid,null::uuid,
      'General Cohort Chat · '||c.name,true
    from me cross join public.cohorts c
    where me.role='administrator' or (me.role='mentee' and public.portal_chat_mentee_enrolled(me.id,c.id))
    union all
    select 'mentors_cohort',c.id,null,null,null,null,null,'Other Mentors · '||c.name,me.role='mentor'
    from me cross join public.cohorts c
    where me.role='administrator' or (me.role='mentor' and public.portal_chat_mentor_assigned(me.id,c.id))
    union all
    select 'group',g.cohort_id,g.id,null,null,null,null,g.name||' · '||c.name,false
    from me cross join public.mentor_groups g join public.cohorts c on c.id=g.cohort_id
    where me.role='administrator'
      or (me.role='mentor' and g.lead_mentor_id=me.id)
      or (me.role='mentee' and exists (select 1 from public.mentor_group_memberships gm
        where gm.group_id=g.id and gm.cohort_id=g.cohort_id and gm.mentee_id=me.id))
    union all
    select 'mentor',g.cohort_id,null,gm.mentee_id,g.lead_mentor_id,null,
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
    select 'mentee_peer',mine.cohort_id,null,least(me.id,peer_enrolment.mentee_id),null,greatest(me.id,peer_enrolment.mentee_id),peer_enrolment.mentee_id,
      coalesce(nullif(trim(p.full_name),''),'Mentee')||' · '||c.name,false
    from me
    join public.memberships mine on mine.mentee_id=me.id and mine.status='active'
    join public.memberships peer_enrolment on peer_enrolment.cohort_id=mine.cohort_id and peer_enrolment.mentee_id<>me.id and peer_enrolment.status='active'
    join public.profiles p on p.id=peer_enrolment.mentee_id
    join public.cohorts c on c.id=mine.cohort_id
    where me.role='mentee' and p.role='mentee' and p.account_status='active'
    union all
    select 'admin_support',null,null,p.id,null,null,
      case when me.role='administrator' then p.id else null end,
      case when me.role='administrator' then coalesce(nullif(trim(p.full_name),''),'Mentee')||' · Mentee' else 'Administrator' end,false
    from me cross join public.profiles p
    where p.role='mentee' and p.account_status='active'
      and (me.role='administrator' or (me.role='mentee' and p.id=me.id))
    union all
    select 'mentor_support',null,null,null,p.id,null,
      case when me.role='administrator' then p.id else null end,
      case when me.role='administrator' then coalesce(nullif(trim(p.full_name),''),'Mentor')||' · Mentor' else 'Administrator' end,false
    from me cross join public.profiles p
    where p.role='mentor' and p.account_status='active'
      and (me.role='administrator' or (me.role='mentor' and p.id=me.id))
  ),
  allowed as (
    select distinct d.* from candidates d
    where public.portal_chat_scope_allowed(d.kind,d.cohort_key,d.group_key,d.mentee_key,d.mentor_key,d.peer_mentee_key)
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
    and public.can_access_chat_room(r.id)
  left join lateral (
    select m.body,m.sender_id,m.created_at from public.chat_messages m
    where m.room_id=r.id order by m.created_at desc,m.id desc limit 1
  ) latest on true;
$$;

revoke all on function public.can_access_chat_room(uuid) from public,anon;
grant execute on function public.can_access_chat_room(uuid) to authenticated;
revoke all on function public.get_or_create_chat_room(uuid,uuid,uuid,text) from public,anon;
grant execute on function public.get_or_create_chat_room(uuid,uuid,uuid,text) to authenticated;
revoke all on function public.list_portal_chat_options() from public,anon;
grant execute on function public.list_portal_chat_options() to authenticated;

-- Restrict mentor READ access on explicitly cohort-scoped portal tables too.
-- This does not grant any new table access or alter administrator/mentee rules.
create or replace function public.portal_mentor_can_view_cohort(p_cohort uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.profiles p where p.id=auth.uid() and p.role='mentor')
    then exists (
      select 1 from public.profiles p join public.mentor_assignments a on a.mentor_id=p.id
      where p.id=auth.uid() and p.account_status='active' and p.must_change_password is false
        and a.cohort_id=p_cohort
    )
    else true end;
$$;
revoke all on function public.portal_mentor_can_view_cohort(uuid) from public,anon;
grant execute on function public.portal_mentor_can_view_cohort(uuid) to authenticated;

drop policy if exists portal_mentor_cohort_guard on public.cohorts;
create policy portal_mentor_cohort_guard on public.cohorts
  as restrictive for select to authenticated using (public.portal_mentor_can_view_cohort(id));

do $$
declare t text;
begin
  foreach t in array array['mentor_groups','mentor_group_memberships','mentor_assignments','memberships','lessons','learning_resources','live_sessions']
  loop
    execute format('drop policy if exists portal_mentor_cohort_guard on public.%I',t);
    execute format('create policy portal_mentor_cohort_guard on public.%I as restrictive for select to authenticated using (public.portal_mentor_can_view_cohort(cohort_id))',t);
  end loop;
end;
$$;

create or replace function public.portal_mentor_can_view_recording(p_session uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.portal_mentor_can_view_cohort((select s.cohort_id from public.live_sessions s where s.id=p_session));
$$;
revoke all on function public.portal_mentor_can_view_recording(uuid) from public,anon;
grant execute on function public.portal_mentor_can_view_recording(uuid) to authenticated;
drop policy if exists portal_mentor_cohort_guard on public.recordings;
create policy portal_mentor_cohort_guard on public.recordings
  as restrictive for select to authenticated using (public.portal_mentor_can_view_recording(session_id));

notify pgrst, 'reload schema';
commit;
