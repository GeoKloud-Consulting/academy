-- Chat message names, shared pins and personal stars.
-- Sender names are exposed only to participants who can already read the room.

create or replace function public.get_chat_sender_names(p_room_id uuid)
returns table(sender_id uuid, full_name text)
language sql
stable
security definer
set search_path = public
as $$
  select distinct p.id, coalesce(nullif(trim(p.full_name), ''), 'Unknown member')
  from public.chat_messages m
  join public.profiles p on p.id = m.sender_id
  where m.room_id = p_room_id
    and public.can_access_chat_room(p_room_id);
$$;

revoke all on function public.get_chat_sender_names(uuid) from public, anon;
grant execute on function public.get_chat_sender_names(uuid) to authenticated;

create table if not exists public.chat_message_pins (
  message_id uuid primary key references public.chat_messages(id) on delete cascade,
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  pinned_by uuid not null references public.profiles(id) on delete cascade,
  pinned_at timestamptz not null default now()
);

create index if not exists chat_message_pins_room_idx
  on public.chat_message_pins(room_id, pinned_at desc);

create table if not exists public.chat_message_stars (
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  starred_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create index if not exists chat_message_stars_user_idx
  on public.chat_message_stars(user_id, starred_at desc);

alter table public.chat_message_pins enable row level security;
alter table public.chat_message_stars enable row level security;

drop policy if exists chat_message_pins_read on public.chat_message_pins;
create policy chat_message_pins_read on public.chat_message_pins
for select to authenticated
using (public.can_access_chat_room(room_id));

drop policy if exists chat_message_pins_add on public.chat_message_pins;
create policy chat_message_pins_add on public.chat_message_pins
for insert to authenticated
with check (
  pinned_by = auth.uid()
  and public.can_access_chat_room(room_id)
  and exists (
    select 1 from public.chat_messages m
    where m.id = message_id and m.room_id = chat_message_pins.room_id
  )
);

drop policy if exists chat_message_pins_remove on public.chat_message_pins;
create policy chat_message_pins_remove on public.chat_message_pins
for delete to authenticated
using (public.can_access_chat_room(room_id));

drop policy if exists chat_message_stars_read on public.chat_message_stars;
create policy chat_message_stars_read on public.chat_message_stars
for select to authenticated
using (
  user_id = auth.uid()
  and exists (
    select 1 from public.chat_messages m
    where m.id = message_id and public.can_access_chat_room(m.room_id)
  )
);

drop policy if exists chat_message_stars_add on public.chat_message_stars;
create policy chat_message_stars_add on public.chat_message_stars
for insert to authenticated
with check (
  user_id = auth.uid()
  and exists (
    select 1 from public.chat_messages m
    where m.id = message_id and public.can_access_chat_room(m.room_id)
  )
);

drop policy if exists chat_message_stars_remove on public.chat_message_stars;
create policy chat_message_stars_remove on public.chat_message_stars
for delete to authenticated
using (user_id = auth.uid());

grant select, insert, delete on public.chat_message_pins to authenticated;
grant select, insert, delete on public.chat_message_stars to authenticated;

notify pgrst, 'reload schema';
