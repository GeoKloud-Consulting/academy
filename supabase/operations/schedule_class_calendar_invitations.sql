-- Existing Vault and Resend credentials are reused. Only one schedule is
-- installed (named cron job); the worker stays inactive while mode is off.
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$
begin
  if not exists(select 1 from vault.decrypted_secrets where name='portal_chat_email_worker_secret'
    and decrypted_secret~'^[a-fA-F0-9]{64}$') then
    raise exception 'Configure the existing portal chat email worker secret in Vault first';
  end if;
end;
$$;
select cron.schedule('portal-class-calendar-invitations','*/5 * * * *',$job$
  select net.http_post(
    url:='https://lgcaqpunasfftxuzokrg.supabase.co/functions/v1/send-class-calendar-invitations',
    headers:=jsonb_build_object('Content-Type','application/json','x-chat-notification-key',
      (select decrypted_secret from vault.decrypted_secrets where name='portal_chat_email_worker_secret' limit 1)),
    body:='{}'::jsonb,timeout_milliseconds:=60000)
  where exists(select 1 from public.portal_class_calendar_config cfg where cfg.mode in ('test','live'))
    and exists(select 1 from public.portal_class_calendar_events e where e.retain_until>now());
$job$);
