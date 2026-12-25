-- =========================================================
-- GeoKloud Academy: Public Opportunities Read Access
-- =========================================================

-- Allow public visitors to read opportunities.
-- RLS restricts visibility to published records only.
grant select on public.opportunities to anon;

-- Allow public visitors to read sources linked to
-- published opportunities only.
grant select on public.opportunity_sources to anon;

-- Allow public visitors to read evidence linked to
-- published opportunities only.
grant select on public.opportunity_evidence to anon;