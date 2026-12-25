ALTER TABLE public.opportunity_sources
    ADD COLUMN IF NOT EXISTS discovery_url text,
    ADD COLUMN IF NOT EXISTS discovery_method text NOT NULL DEFAULT 'webpage',
    ADD COLUMN IF NOT EXISTS feed_url text,
    ADD COLUMN IF NOT EXISTS allowed_domains text[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS last_http_status integer,
    ADD COLUMN IF NOT EXISTS last_error text;

ALTER TABLE public.opportunity_sources
    ADD CONSTRAINT opportunity_sources_discovery_method_check
    CHECK (
        discovery_method IN (
            'webpage',
            'rss',
            'api',
            'sitemap',
            'manual'
        )
    );

CREATE INDEX IF NOT EXISTS
    idx_opportunity_sources_discovery_method
ON public.opportunity_sources (discovery_method)
WHERE discovery_enabled = true;