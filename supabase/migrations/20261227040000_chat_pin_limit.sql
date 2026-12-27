-- Enforce a maximum of three pinned messages in each conversation.
-- The room row lock serializes concurrent pin attempts in the same room.

create or replace function public.enforce_chat_message_pin_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  current_pin_count integer;
begin
  perform 1
  from public.chat_rooms
  where id = new.room_id
  for update;

  select count(*)
  into current_pin_count
  from public.chat_message_pins
  where room_id = new.room_id
    and message_id <> new.message_id;

  if current_pin_count >= 3 then
    raise exception 'A conversation can have no more than three pinned messages. Unpin one before pinning another.'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists chat_message_pins_limit on public.chat_message_pins;
create trigger chat_message_pins_limit
before insert on public.chat_message_pins
for each row execute function public.enforce_chat_message_pin_limit();

revoke all on function public.enforce_chat_message_pin_limit() from public, anon, authenticated;

notify pgrst, 'reload schema';
