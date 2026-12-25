-- =========================================================
-- GeoKloud Academy: Opportunities Board Admin Security
-- =========================================================

-- 1. Protected administrator registry
create table public.opportunity_admins (
    user_id uuid primary key references auth.users(id)
        on delete cascade,
    created_at timestamptz not null default now()
);

alter table public.opportunity_admins enable row level security;

-- 2. Register the initial administrator
insert into public.opportunity_admins (user_id)
values ('d68b0216-20bc-4e49-b145-72b3ba804506')
on conflict (user_id) do nothing;

-- 3. Secure administrator verification function
create or replace function public.is_opportunities_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.opportunity_admins
        where user_id = (select auth.uid())
    );
$$;

-- Allow authenticated users to check their own admin status.
revoke all on function public.is_opportunities_admin() from public;
grant execute on function public.is_opportunities_admin()
    to authenticated;

-- 4. Administrator management policies

create policy "Admins manage opportunity sources"
on public.opportunity_sources
for all
to authenticated
using (public.is_opportunities_admin())
with check (public.is_opportunities_admin());

create policy "Admins manage opportunities"
on public.opportunities
for all
to authenticated
using (public.is_opportunities_admin())
with check (public.is_opportunities_admin());

create policy "Admins manage opportunity evidence"
on public.opportunity_evidence
for all
to authenticated
using (public.is_opportunities_admin())
with check (public.is_opportunities_admin());

create policy "Admins manage AI discoveries"
on public.opportunity_discoveries
for all
to authenticated
using (public.is_opportunities_admin())
with check (public.is_opportunities_admin());

create policy "Admins manage monitoring records"
on public.opportunity_monitoring
for all
to authenticated
using (public.is_opportunities_admin())
with check (public.is_opportunities_admin());

-- 5. Explicitly grant authenticated table operations.
-- RLS policies above determine which authenticated users
-- are actually permitted to perform these operations.

grant select, insert, update, delete
on public.opportunity_sources,
   public.opportunities,
   public.opportunity_evidence,
   public.opportunity_discoveries,
   public.opportunity_monitoring
to authenticated;