-- Run after 20261228030000_portal_chat_mentor_inbox_privacy.sql in the SQL editor.
-- Uses existing active accounts and their assignments; no changes are retained.
begin;
do $$
declare
  account record;
  checked integer := 0;
  test_cohort uuid;
  forbidden_kind text;
  directory_room record;
  opened_room uuid;
begin
  select id into test_cohort from public.cohorts limit 1;
  for account in
    select id,role from public.profiles
    where account_status='active' and must_change_password=false
      and role in ('administrator','mentor','mentee')
  loop
    perform set_config('request.jwt.claim.sub',account.id::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',account.id,'role','authenticated')::text,true);
    if auth.uid() is distinct from account.id then
      raise exception 'Could not simulate caller identity';
    end if;

    if account.role='mentor' and exists (
      select 1 from public.list_portal_chat_options() d
      where d.room_type not in ('mentors_cohort','group','mentor','mentor_support')
        or (d.room_type='mentor' and (d.room_id is null or d.last_created_at is null))
        or (d.cohort_id is not null and not exists (
          select 1 from public.mentor_assignments a
          where a.mentor_id=account.id and a.cohort_id=d.cohort_id
        ))
    ) then raise exception 'Mentor directory contains an unassigned cohort or room type'; end if;

    if account.role='mentee' and exists (
      select 1 from public.list_portal_chat_options() d
      where d.room_type not in ('cohort','group','mentor','mentee_peer','admin_support')
        or (d.cohort_id is not null and not exists (
          select 1 from public.memberships m
          where m.mentee_id=account.id and m.cohort_id=d.cohort_id and m.status='active'
        ))
        or (d.room_type='mentee_peer' and (
          d.peer_id=account.id or not exists (
            select 1 from public.memberships m
            where m.mentee_id=d.peer_id and m.cohort_id=d.cohort_id and m.status='active'
          )
        ))
    ) then raise exception 'Mentee directory contains an unrelated room or peer'; end if;

    if account.role='administrator' and exists (
      select 1 from public.list_portal_chat_options() where room_type in ('mentor','mentee_peer','mentor_peer')
    ) then raise exception 'Private participant DMs leaked into administrator directory'; end if;

    if exists (
      select 1 from public.list_portal_chat_options() d
      where d.room_id is not null and not public.can_access_chat_room(d.room_id)
    ) then raise exception 'Directory contains an inaccessible room'; end if;

    if exists (
      select 1 from public.chat_rooms r
      where public.can_access_chat_room(r.id)
        and not (account.role='mentor' and r.room_type='mentor' and not exists(select 1 from public.chat_messages m where m.room_id=r.id))
        and not exists (
        select 1 from public.list_portal_chat_options() d where d.room_id=r.id
      )
    ) then raise exception 'Room access does not match permitted chat directory'; end if;

    forbidden_kind := case account.role when 'mentor' then 'cohort' when 'mentee' then 'mentors_cohort' else null end;
    if test_cohort is not null and forbidden_kind is not null then
      begin
        perform public.get_or_create_chat_room(test_cohort,null,null,forbidden_kind);
        raise exception 'Forbidden cohort chat creation succeeded';
      exception when insufficient_privilege then null;
      end;
    end if;

    -- Open one eligible conversation of each type and verify the same ID is
    -- returned on a second open. All temporary room creations are rolled back.
    for directory_room in
      select distinct on (d.room_type) d.*
      from public.list_portal_chat_options() d
      order by d.room_type,d.label
    loop
      opened_room := public.get_or_create_chat_room(directory_room.cohort_id,directory_room.group_id,directory_room.peer_id,directory_room.room_type);
      if opened_room is null or not public.can_access_chat_room(opened_room)
        or opened_room is distinct from public.get_or_create_chat_room(directory_room.cohort_id,directory_room.group_id,directory_room.peer_id,directory_room.room_type)
        or (directory_room.room_id is not null and directory_room.room_id<>opened_room)
      then raise exception 'Eligible room could not be opened consistently: %',directory_room.room_type; end if;
    end loop;
    checked := checked+1;
  end loop;
  raise notice 'Chat role directory checks passed for % active accounts. Test room changes will roll back.',checked;
end;
$$;
rollback;
