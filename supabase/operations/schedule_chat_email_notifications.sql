-- Run only after deploying send-chat-email-notifications and creating a Vault
-- secret named portal_chat_email_worker_secret using the same random value as
-- CHAT_EMAIL_WORKER_SECRET in the Edge Function secrets. Never commit values.
-- The migration leaves delivery disabled.
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name='portal_chat_email_worker_secret'
    and decrypted_secret ~ '^[a-fA-F0-9]{64}$') then
    raise exception 'Configure the portal chat email worker token in Vault first';
  end if;
end;
$$;

select cron.schedule(
  'portal-chat-email-dispatch',
  '* * * * *',
  $job$
    select net.http_post(
      url:='https://lgcaqpunasfftxuzokrg.supabase.co/functions/v1/send-chat-email-notifications',
      headers:=jsonb_build_object(
        'Content-Type','application/json',
        'x-chat-notification-key',(select decrypted_secret from vault.decrypted_secrets
          where name='portal_chat_email_worker_secret' limit 1)),
      body:='{}'::jsonb,
      timeout_milliseconds:=60000
    )
    where exists (select 1 from public.chat_email_configuration c
      where c.singleton and c.mode in ('test','live'));
  $job$
);
