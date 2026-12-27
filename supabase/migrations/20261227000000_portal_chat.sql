-- GeoKloud Academy portal chat foundation.
-- Administrators can handle incoming mentee support requests, but do not receive
-- a personal/support-chat option. Apply only after review and explicit approval.

create table if not exists public.chat_rooms (
  id uuid primary key default gen_random_uuid(),
  room_type text not null check (room_type in ('group','cohort','mentor','admin_support')),
  cohort_id uuid references public.cohorts(id) on delete cascade,
  group_id uuid references public.mentor_groups(id) on delete cascade,
  mentee_id uuid references public.profiles(id) on delete cascade,
  mentor_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint chat_rooms_scope_check check (
    (room_type = 'group' and group_id is not null and cohort_id is not null and mentee_id is null and mentor_id is null)
    or (room_type = 'cohort' and cohort_id is not null and group_id is null and mentee_id is null and mentor_id is null)
    or (room_type = 'mentor' and cohort_id is not null and group_id is null and mentee_id is not null and mentor_id is not null and mentee_id <> mentor_id)
    or (room_type = 'admin_support' and cohort_id is null and group_id is null and mentee_id is not null and mentor_id is null)
  )
);

create unique index if not exists chat_rooms_group_unique
  on public.chat_rooms(group_id) where room_type = 'group';
create unique index if not exists chat_rooms_cohort_unique
  on public.chat_rooms(cohort_id) where room_type = 'cohort';
create unique index if not exists chat_rooms_mentor_unique
  on public.chat_rooms(cohort_id, mentee_id, mentor_id) where room_type = 'mentor';
create unique index if not exists chat_rooms_support_unique
  on public.chat_rooms(mentee_id) where room_type = 'admin_support';

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 5000),
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_room_created_idx
  on public.chat_messages(room_id, created_at);

create or replace function public.can_access_chat_room(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.chat_rooms r
    join public.profiles me on me.id = auth.uid()
    where r.id = p_room_id
      and me.account_status = 'active'
      and me.must_change_password = false
      and (
        -- Admins can moderate group/cohort rooms and respond to incoming
        -- mentee support requests, but cannot access private mentor chats.
        (me.role = 'administrator' and r.room_type in ('group','cohort','admin_support'))
        or (
          r.room_type = 'group'
          and (
            exists (
              select 1 from public.mentor_groups g
              where g.id = r.group_id and g.lead_mentor_id = auth.uid()
            )
            or exists (
              select 1 from public.mentor_group_memberships gm
              where gm.group_id = r.group_id and gm.mentee_id = auth.uid()
            )
          )
        )
        or (
          r.room_type = 'cohort'
          and me.role = 'mentee'
          and exists (
            select 1 from public.memberships m
            where m.cohort_id = r.cohort_id
              and m.mentee_id = auth.uid()
              and m.status = 'active'
          )
        )
        or (
          r.room_type = 'mentor'
          and (
            (me.role = 'mentee' and r.mentee_id = auth.uid())
            or (me.role = 'mentor' and r.mentor_id = auth.uid())
          )
          and exists (
            select 1
            from public.mentor_groups g
            join public.mentor_group_memberships gm
              on gm.group_id = g.id and gm.cohort_id = g.cohort_id
            where g.cohort_id = r.cohort_id
              and g.lead_mentor_id = r.mentor_id
              and gm.mentee_id = r.mentee_id
          )
        )
        or (
          r.room_type = 'admin_support'
          and me.role = 'mentee'
          and r.mentee_id = auth.uid()
        )
      )
  );
$$;

alter table public.chat_rooms enable row level security;
alter table public.chat_messages enable row level security;

revoke all on function public.can_access_chat_room(uuid) from public, anon;
grant execute on function public.can_access_chat_room(uuid) to authenticated;

drop policy if exists chat_rooms_select_access on public.chat_rooms;
create policy chat_rooms_select_access on public.chat_rooms
for select to authenticated
using (public.can_access_chat_room(id));

drop policy if exists chat_messages_select_access on public.chat_messages;
create policy chat_messages_select_access on public.chat_messages
for select to authenticated
using (public.can_access_chat_room(room_id));

drop policy if exists chat_messages_insert_access on public.chat_messages;
create policy chat_messages_insert_access on public.chat_messages
for insert to authenticated
with check (
  sender_id = auth.uid()
  and public.can_access_chat_room(room_id)
);

-- Rooms are created through the validated RPC; clients cannot insert room rows directly.
revoke insert, update, delete on public.chat_rooms from anon, authenticated;
grant select on public.chat_rooms to authenticated;
grant select, insert on public.chat_messages to authenticated;

drop function if exists public.get_or_create_chat_room(text, uuid, uuid, uuid);

create or replace function public.get_or_create_chat_room(
  p_cohort_id uuid default null,
  p_group_id uuid default null,
  p_peer_id uuid default null,
  p_room_type text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_room_id uuid;
  v_cohort_id uuid;
  v_mentee_id uuid;
  v_mentor_id uuid;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;

  select role into v_role
  from public.profiles
  where id = v_uid
    and account_status = 'active'
    and must_change_password = false;

  if v_role is null then raise exception 'An active portal account is required'; end if;

  if p_room_type = 'group' then
    select g.cohort_id into v_cohort_id
    from public.mentor_groups g
    where g.id = p_group_id
      and (
        g.lead_mentor_id = v_uid
        or exists (
          select 1 from public.mentor_group_memberships gm
          where gm.group_id = g.id and gm.mentee_id = v_uid
        )
        or v_role = 'administrator'
      );
    if v_cohort_id is null then raise exception 'You are not permitted to access this mentor group'; end if;
    insert into public.chat_rooms(room_type, cohort_id, group_id)
    values ('group', v_cohort_id, p_group_id)
    on conflict do nothing;
    select id into v_room_id from public.chat_rooms where room_type='group' and group_id=p_group_id;

  elsif p_room_type = 'cohort' then
    if v_role <> 'administrator' and (
      v_role <> 'mentee' or not exists (
        select 1 from public.memberships m
        where m.cohort_id=p_cohort_id and m.mentee_id=v_uid and m.status='active'
      )
    ) then raise exception 'Cohort chat is available only to enrolled mentees and administrators'; end if;
    if p_cohort_id is null then raise exception 'Select a cohort'; end if;
    insert into public.chat_rooms(room_type, cohort_id) values ('cohort',p_cohort_id)
    on conflict do nothing;
    select id into v_room_id from public.chat_rooms where room_type='cohort' and cohort_id=p_cohort_id;

  elsif p_room_type = 'mentor' then
    if v_role = 'mentee' then
      v_mentee_id := v_uid; v_mentor_id := p_peer_id;
    elsif v_role = 'mentor' then
      v_mentee_id := p_peer_id; v_mentor_id := v_uid;
    else
      raise exception 'Mentor chat is available only to a mentee and their lead mentor';
    end if;
    select g.cohort_id into v_cohort_id
    from public.mentor_groups g
    join public.mentor_group_memberships gm
      on gm.group_id=g.id and gm.cohort_id=g.cohort_id
    where gm.mentee_id=v_mentee_id and g.lead_mentor_id=v_mentor_id
      and (p_cohort_id is null or g.cohort_id=p_cohort_id)
    limit 1;
    if v_cohort_id is null then raise exception 'This mentor is not the mentee lead mentor'; end if;
    insert into public.chat_rooms(room_type,cohort_id,mentee_id,mentor_id)
    values ('mentor',v_cohort_id,v_mentee_id,v_mentor_id)
    on conflict do nothing;
    select id into v_room_id from public.chat_rooms
    where room_type='mentor' and cohort_id=v_cohort_id
      and mentee_id=v_mentee_id and mentor_id=v_mentor_id;

  elsif p_room_type = 'admin_support' then
    if v_role = 'mentee' then
      v_mentee_id := v_uid;
    elsif v_role = 'administrator' and p_peer_id is not null then
      -- Admins may open a mentee's incoming support request from the support
      -- inbox; there is no administrator-owned support room.
      v_mentee_id := p_peer_id;
      if not exists (
        select 1 from public.profiles p
        where p.id=v_mentee_id and p.role='mentee'
          and p.account_status='active' and p.must_change_password=false
      ) then
        raise exception 'Select an active mentee account';
      end if;
    else
      raise exception 'Support conversations are opened by mentees or from the administrator support inbox';
    end if;
    insert into public.chat_rooms(room_type,mentee_id) values ('admin_support',v_mentee_id)
    on conflict do nothing;
    select id into v_room_id from public.chat_rooms where room_type='admin_support' and mentee_id=v_mentee_id;

  else
    raise exception 'Unsupported chat room type';
  end if;

  if v_room_id is null then raise exception 'Could not create or retrieve chat room'; end if;
  return v_room_id;
end;
$$;

revoke all on function public.get_or_create_chat_room(uuid,uuid,uuid,text) from public, anon;
grant execute on function public.get_or_create_chat_room(uuid,uuid,uuid,text) to authenticated;

notify pgrst, 'reload schema';
