-- =========================================================
-- GeoKloud Academy: Opportunities Board - Core Schema
-- =========================================================

create extension if not exists pgcrypto;

-- 1. Opportunity sources
create table public.opportunity_sources (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    website_url text not null,
    source_type text,
    country text,
    is_trusted boolean not null default false,
    is_active boolean not null default true,
    last_checked_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- 2. Opportunities
create table public.opportunities (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    slug text not null unique,
    organisation text not null,
    category text not null,
    location text,
    country text,
    description text,
    eligibility text,
    funding_details text,
    requirements text,
    required_documents text,
    deadline timestamptz,
    application_url text not null,
    source_id uuid references public.opportunity_sources(id)
        on delete set null,
    source_url text,
    status text not null default 'pending'
        check (status in ('pending', 'approved', 'published', 'rejected', 'expired', 'archived')),
    is_featured boolean not null default false,
    is_verified boolean not null default false,
    verification_notes text,
    published_at timestamptz,
    last_verified_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- 3. Evidence collected during discovery and verification
create table public.opportunity_evidence (
    id uuid primary key default gen_random_uuid(),
    opportunity_id uuid not null references public.opportunities(id)
        on delete cascade,
    source_id uuid references public.opportunity_sources(id)
        on delete set null,
    evidence_url text not null,
    evidence_type text,
    evidence_summary text,
    checked_at timestamptz not null default now(),
    created_at timestamptz not null default now()
);

-- 4. AI discovery runs and extracted records
create table public.opportunity_discoveries (
    id uuid primary key default gen_random_uuid(),
    source_id uuid references public.opportunity_sources(id)
        on delete set null,
    extracted_data jsonb not null default '{}'::jsonb,
    ai_confidence numeric(5,2),
    verification_status text not null default 'unreviewed'
        check (verification_status in ('unreviewed', 'verified', 'uncertain', 'rejected')),
    review_notes text,
    opportunity_id uuid references public.opportunities(id)
        on delete set null,
    discovered_at timestamptz not null default now(),
    reviewed_at timestamptz
);

-- 5. Monitoring history
create table public.opportunity_monitoring (
    id uuid primary key default gen_random_uuid(),
    opportunity_id uuid not null references public.opportunities(id)
        on delete cascade,
    check_type text not null,
    result text,
    details text,
    checked_at timestamptz not null default now()
);

-- 6. Useful indexes
create index opportunities_status_idx
    on public.opportunities(status);

create index opportunities_category_idx
    on public.opportunities(category);

create index opportunities_deadline_idx
    on public.opportunities(deadline);

create index opportunities_published_at_idx
    on public.opportunities(published_at desc);

create index discoveries_status_idx
    on public.opportunity_discoveries(verification_status);

create index evidence_opportunity_idx
    on public.opportunity_evidence(opportunity_id);

create index monitoring_opportunity_idx
    on public.opportunity_monitoring(opportunity_id, checked_at desc);

-- 7. Enable Row Level Security
alter table public.opportunity_sources enable row level security;
alter table public.opportunities enable row level security;
alter table public.opportunity_evidence enable row level security;
alter table public.opportunity_discoveries enable row level security;
alter table public.opportunity_monitoring enable row level security;

-- 8. Public visitors can read published opportunities only
create policy "Public can view published opportunities"
on public.opportunities
for select
to anon, authenticated
using (status = 'published');

-- Public visitors can read trusted sources linked to published opportunities
create policy "Public can view sources of published opportunities"
on public.opportunity_sources
for select
to anon, authenticated
using (
    exists (
        select 1
        from public.opportunities o
        where o.source_id = opportunity_sources.id
          and o.status = 'published'
    )
);

-- Public visitors can read evidence for published opportunities
create policy "Public can view published opportunity evidence"
on public.opportunity_evidence
for select
to anon, authenticated
using (
    exists (
        select 1
        from public.opportunities o
        where o.id = opportunity_evidence.opportunity_id
          and o.status = 'published'
    )
);

-- No public policies are created for AI discoveries or monitoring.
-- Admin/service access will be configured separately.