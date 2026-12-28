-- Protect only the portal's self-reported contact phone in existing Auth metadata.
-- Does not change Auth's phone sign-in/MFA field or block unrelated metadata updates.
-- Legacy local/unformatted numbers may be completed once; valid international
-- numbers (including existing ones) cannot be changed or removed after saving.
create or replace function public.portal_guard_profile_phone()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_phone jsonb := old.raw_user_meta_data -> 'phone_number';
  new_phone jsonb := new.raw_user_meta_data -> 'phone_number';
  old_text text := old.raw_user_meta_data ->> 'phone_number';
  new_text text := new.raw_user_meta_data ->> 'phone_number';
begin
  -- Passwords, names, sign-ins, and other metadata are unaffected.
  if new_phone is not distinct from old_phone then
    return new;
  end if;

  if pg_catalog.jsonb_typeof(old_phone) = 'string'
     and old_text ~ '^[+][1-9][0-9]{6,14}$' then
    raise exception using
      errcode = '23514',
      message = 'The saved profile phone number is locked.';
  end if;

  if pg_catalog.jsonb_typeof(new_phone) is distinct from 'string'
     or new_text is null
     or new_text !~ '^[+][1-9][0-9]{6,14}$' then
    raise exception using
      errcode = '23514',
      message = 'Use international phone format with a plus sign and 7 to 15 digits.';
  end if;

  return new;
end;
$$;

revoke all on function public.portal_guard_profile_phone() from public, anon, authenticated;

drop trigger if exists portal_profile_phone_lock on auth.users;
create trigger portal_profile_phone_lock
before update of raw_user_meta_data on auth.users
for each row execute function public.portal_guard_profile_phone();
