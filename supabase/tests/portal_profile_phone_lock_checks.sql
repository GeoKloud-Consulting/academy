-- Non-destructive verification: a temp table exercises the deployed trigger
-- function without editing any real authentication accounts.
begin;

do $$
begin
  if not exists (
      select 1 from pg_catalog.pg_trigger
      where tgrelid = 'auth.users'::regclass
        and tgname = 'portal_profile_phone_lock'
        and not tgisinternal
        and tgenabled in ('O', 'A')
        and tgfoid = 'public.portal_guard_profile_phone()'::regprocedure
  ) then
    raise exception 'Phone lock trigger is not enabled on auth.users';
  end if;
end;
$$;

create temporary table portal_phone_lock_test (
  id integer primary key,
  raw_user_meta_data jsonb
);

create trigger test_phone_lock
before update of raw_user_meta_data on portal_phone_lock_test
for each row execute function public.portal_guard_profile_phone();

insert into portal_phone_lock_test values
  (1, '{}'::jsonb),
  (2, '{"phone_number":"8031234567","full_name":"Legacy"}'::jsonb),
  (3, '{"phone_number":"+2348031234567","full_name":"Existing"}'::jsonb);

do $$
declare
  attempted jsonb;
begin
  for attempted in
    select value from jsonb_array_elements('[{"phone_number":"abc"},{"phone_number":"2341234567"},{"phone_number":null},{"phone_number":"+23412"},{"phone_number":"+0123456789"},{"phone_number":1234567890}]'::jsonb)
  loop
    begin
      update portal_phone_lock_test set raw_user_meta_data = attempted where id = 1;
      raise exception 'Invalid phone number accepted';
    exception when check_violation then null;
    end;
  end loop;

  update portal_phone_lock_test set raw_user_meta_data = '{"phone_number":"+2348031234567"}' where id = 1;
  update portal_phone_lock_test set raw_user_meta_data = '{"phone_number":"+2348031234567","full_name":"Legacy"}' where id = 2;
  -- A subsequent change, deletion, or type change must fail.
  for attempted in
    select value from jsonb_array_elements('[{"phone_number":"+447700900123"},{},{"phone_number":null},{"phone_number":2348031234567}]'::jsonb)
  loop
    begin
      update portal_phone_lock_test set raw_user_meta_data = attempted;
      raise exception 'Locked phone number was changed or removed';
    exception when check_violation then null;
    end;
  end loop;
  -- Unrelated metadata updates must succeed.
  update portal_phone_lock_test set raw_user_meta_data = raw_user_meta_data || '{"full_name":"Updated"}'::jsonb;
  if (select count(*) from portal_phone_lock_test where raw_user_meta_data->>'phone_number' = '+2348031234567'
      and raw_user_meta_data->>'full_name' = 'Updated') <> 3 then
    raise exception 'Saved numbers or unrelated metadata were not retained';
  end if;
end;
$$;

rollback;
