-- Reuse the trusted existing chat-email worker secret and email sender.
-- Delivery remains OFF until the separate config is set to test/live.
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$
begin
  if not exists(select 1 from vault.decrypted_secrets where name='portal_chat_email_worker_secret' and decrypted_secret~'^[a-fA-F0-9]{64}$') then
    raise exception 'Configure the existing portal chat email worker secret in Vault first';
  end if;
end;
$$;
select cron.schedule('portal-learning-reminders','*/15 8-17 * * *',$job$
  select net.http_post(
    url:='https://lgcaqpunasfftxuzokrg.supabase.co/functions/v1/send-learning-reminders',
    headers:=jsonb_build_object('Content-Type','application/json','x-chat-notification-key',
      (select decrypted_secret from vault.decrypted_secrets where name='portal_chat_email_worker_secret' limit 1)),
    body:='{}'::jsonb,timeout_milliseconds:=60000)
  where exists(select 1 from public.portal_learning_reminder_config where mode in ('test','live'));
$job$);
