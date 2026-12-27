-- Add a cohort-level chat for mentors and administrators only.
-- General cohort chat remains restricted to administrators and enrolled mentees.

alter table public.chat_rooms
  drop constraint if exists chat_rooms_room_type_check;

alter table public.chat_rooms
  add constraint chat_rooms_room_type_check
  check (room_type in ('group','cohort','mentor','admin_support','mentors_cohort'));

alter table public.chat_rooms
  drop constraint if exists chat_rooms_scope_check;

alter table public.chat_rooms
  add constraint chat_rooms_scope_check check (
    (room_type = 'group' and group_id is not null and cohort_id is not null and mentee_id is null and mentor_id is null)
    or (room_type = 'cohort' and cohort_id is not null and group_id is null and mentee_id is null and mentor_id is null)
    or (room_type = 'mentors_cohort' and cohort_id is not null and group_id is null and mentee_id is null and mentor_id is null)
    or (room_type = 'mentor' and cohort_id is not null and group_id is null and mentee_id is not null and mentor_id is not null and mentee_id <> mentor_id)
    or (room_type = 'admin_support' and cohort_id is null and group_id is null and mentee_id is not null and mentor_id is null)
  );

create unique index if not exists chat_rooms_mentors_cohort_unique
  on public.chat_rooms(cohort_id) where room_type = 'mentors_cohort';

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
        (me.role = 'administrator' and r.room_type in ('group','cohort','admin_support','mentors_cohort'))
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
          r.room_type = 'mentors_cohort'
          and me.role = 'mentor'
          and exists (
            select 1 from public.mentor_assignments ma
            where ma.cohort_id = r.cohort_id
              and ma.mentor_id = auth.uid()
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
    if p_cohort_id is null then raise exception 'Select a cohort'; end if;
    if v_role <> 'administrator' and (
      v_role <> 'mentee' or not exists (
        select 1 from public.memberships m
        where m.cohort_id=p_cohort_id and m.mentee_id=v_uid and m.status='active'
      )
    ) then raise exception 'General cohort chat is available only to enrolled mentees and administrators'; end if;
    insert into public.chat_rooms(room_type, cohort_id) values ('cohort',p_cohort_id)
    on conflict do nothing;
    select id into v_room_id from public.chat_rooms where room_type='cohort' and cohort_id=p_cohort_id;

  elsif p_room_type = 'mentors_cohort' then
    if p_cohort_id is null then raise exception 'Select a cohort'; end if;
    if v_role <> 'administrator' and (
      v_role <> 'mentor' or not exists (
        select 1 from public.mentor_assignments ma
        where ma.cohort_id=p_cohort_id and ma.mentor_id=v_uid
      )
    ) then raise exception 'Mentors’ cohort chat is available only to assigned mentors and administrators'; end if;
    insert into public.chat_rooms(room_type, cohort_id)
    values ('mentors_cohort', p_cohort_id)
    on conflict do nothing;
    select id into v_room_id
    from public.chat_rooms
    where room_type='mentors_cohort' and cohort_id=p_cohort_id;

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

revoke all on function public.can_access_chat_room(uuid) from public, anon;
grant execute on function public.can_access_chat_room(uuid) to authenticated;
revoke all on function public.get_or_create_chat_room(uuid,uuid,uuid,text) from public, anon;
grant execute on function public.get_or_create_chat_room(uuid,uuid,uuid,text) to authenticated;

notify pgrst, 'reload schema';
