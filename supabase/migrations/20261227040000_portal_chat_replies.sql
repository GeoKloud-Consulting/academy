-- Link a chat message to the message it replies to.
alter table public.chat_messages
  add column if not exists reply_to_message_id uuid
  references public.chat_messages(id) on delete set null;

create index if not exists chat_messages_reply_to_idx
  on public.chat_messages(reply_to_message_id)
  where reply_to_message_id is not null;

notify pgrst, 'reload schema';
