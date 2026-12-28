-- Apply only after worker deployment and creation of a 64-hex Vault
-- secret named portal_chat_push_worker_secret matching CHAT_PUSH_WORKER_SECRET.
-- This is independent of the email job. Delivery remains disabled by default.
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$
begin
  if not exists(select 1 from vault.decrypted_secrets where name='portal_chat_push_worker_secret'
    and decrypted_secret ~ '^[a-fA-F0-9]{64}$') then
    raise exception 'Configure the chat push worker token in Vault first';
  end if;
end;
$$;
select cron.schedule(
  'portal-chat-push-dispatch','* * * * *',
  $job$
    select net.http_post(
      url:='https://lgcaqpunasfftxuzokrg.supabase.co/functions/v1/send-chat-push-notifications',
      headers:=jsonb_build_object('Content-Type','application/json',
        'x-chat-push-key',(select decrypted_secret from vault.decrypted_secrets
          where name='portal_chat_push_worker_secret' limit 1)),
      body:='{}'::jsonb,timeout_milliseconds:=60000
    )
    where exists(select 1 from public.chat_push_configuration c
      where c.singleton and c.mode in ('test','live'));
  $job$
);
