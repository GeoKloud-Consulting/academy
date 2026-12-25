
-- GeoKloud Academy: Global Opportunity Source Registry
-- Extends the existing opportunity_sources table.

ALTER TABLE public.opportunity_sources
    ADD COLUMN IF NOT EXISTS region text,
    ADD COLUMN IF NOT EXISTS opportunity_categories text[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS language_code text NOT NULL DEFAULT 'en',
    ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 100,
    ADD COLUMN IF NOT EXISTS discovery_enabled boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS last_discovery_at timestamptz,
    ADD COLUMN IF NOT EXISTS source_notes text;

-- Keep source priority within a predictable range.
ALTER TABLE public.opportunity_sources
    DROP CONSTRAINT IF EXISTS opportunity_sources_priority_check;

ALTER TABLE public.opportunity_sources
    ADD CONSTRAINT opportunity_sources_priority_check
    CHECK (priority BETWEEN 1 AND 1000);

-- Prevent duplicate source websites.
CREATE UNIQUE INDEX IF NOT EXISTS opportunity_sources_website_url_unique
    ON public.opportunity_sources (website_url);

-- Efficiently retrieve active, trusted sources for global discovery.
CREATE INDEX IF NOT EXISTS opportunity_sources_discovery_idx
    ON public.opportunity_sources (priority, country)
    WHERE is_active = true
      AND is_trusted = true
      AND discovery_enabled = true;

-- Record supported global geographic coverage.
COMMENT ON COLUMN public.opportunity_sources.region IS
    'Geographic coverage: Global, Africa, Europe, Asia, North America, South America, Oceania, Middle East, or a specific subregion.';

COMMENT ON COLUMN public.opportunity_sources.opportunity_categories IS
    'Opportunity categories this source is relevant to.';

COMMENT ON COLUMN public.opportunity_sources.discovery_enabled IS
    'Whether the automated discovery engine may scan this source.';

COMMENT ON COLUMN public.opportunity_sources.priority IS
    'Discovery priority: lower numbers are checked first.';
