-- GeoKloud Academy: Global Opportunity Source Registry
-- Initial curated registry of official sources.
-- Registration does not automatically verify or publish opportunities.

INSERT INTO public.opportunity_sources (
    name,
    website_url,
    source_type,
    country,
    region,
    opportunity_categories,
    language_code,
    priority,
    is_trusted,
    is_active,
    discovery_enabled,
    source_notes
)
VALUES

-- GLOBAL AND INTERNATIONAL
(
    'United Nations Careers',
    'https://careers.un.org/',
    'International Organisation',
    NULL,
    'Global',
    ARRAY['Jobs & Careers','Internships'],
    'en', 1, true, true, true,
    'Official United Nations careers portal.'
),
(
    'UNESCO',
    'https://www.unesco.org/',
    'International Organisation',
    NULL,
    'Global',
    ARRAY['Jobs & Careers','Internships','Fellowships','Grants','Training'],
    'en', 2, true, true, true,
    'Official UNESCO portal; individual opportunity pages require verification.'
),
(
    'UNICEF Careers',
    'https://www.unicef.org/careers',
    'International Organisation',
    NULL,
    'Global',
    ARRAY['Jobs & Careers','Internships'],
    'en', 2, true, true, true,
    'Official UNICEF careers and internship information.'
),
(
    'UNDP',
    'https://www.undp.org/',
    'International Organisation',
    NULL,
    'Global',
    ARRAY['Jobs & Careers','Internships','Grants','Training'],
    'en', 2, true, true, true,
    'Official United Nations Development Programme portal.'
),
(
    'World Bank',
    'https://www.worldbank.org/',
    'International Organisation',
    NULL,
    'Global',
    ARRAY['Jobs & Careers','Internships','Research','Grants','Conferences & Events'],
    'en', 2, true, true, true,
    'Official World Bank opportunities and programmes portal.'
),

-- AFRICA
(
    'African Union',
    'https://au.int/',
    'Regional Organisation',
    NULL,
    'Africa',
    ARRAY['Jobs & Careers','Internships','Fellowships','Grants','Training','Conferences & Events'],
    'en', 3, true, true, true,
    'Official African Union portal.'
),
(
    'African Development Bank',
    'https://www.afdb.org/',
    'Regional Development Bank',
    NULL,
    'Africa',
    ARRAY['Jobs & Careers','Internships','Grants','Research','Training'],
    'en', 3, true, true, true,
    'Official African Development Bank portal.'
),
(
    'African Academy of Sciences',
    'https://aasciences.africa/',
    'Research Organisation',
    NULL,
    'Africa',
    ARRAY['Research','Fellowships','Grants','Training','Conferences & Events'],
    'en', 3, true, true, true,
    'Official African Academy of Sciences portal.'
),

-- EUROPE
(
    'EURAXESS',
    'https://euraxess.ec.europa.eu/',
    'Research Network',
    NULL,
    'Europe',
    ARRAY['Jobs & Careers','Research','Fellowships','Grants'],
    'en', 3, true, true, true,
    'European research jobs, funding and mobility opportunities.'
),
(
    'European Commission Funding & Tenders',
    'https://ec.europa.eu/info/funding-tenders/opportunities/portal/',
    'Government',
    NULL,
    'Europe',
    ARRAY['Research','Grants','Conferences & Events'],
    'en', 3, true, true, true,
    'Official European Commission funding and tender portal.'
),
(
    'European Space Agency',
    'https://www.esa.int/',
    'Space Agency',
    NULL,
    'Europe',
    ARRAY['Jobs & Careers','Internships','Research','Training','Conferences & Events'],
    'en', 3, true, true, true,
    'Official ESA portal; includes Earth observation and space science opportunities.'
),

-- NORTH AMERICA
(
    'National Science Foundation',
    'https://www.nsf.gov/',
    'Government Research Agency',
    'United States',
    'North America',
    ARRAY['Research','Grants','Fellowships','Training'],
    'en', 3, true, true, true,
    'Official United States National Science Foundation portal.'
),
(
    'NASA',
    'https://www.nasa.gov/',
    'Space Agency',
    'United States',
    'North America',
    ARRAY['Jobs & Careers','Internships','Research','Fellowships','Training'],
    'en', 3, true, true, true,
    'Official NASA portal; relevant to Earth science, remote sensing and geospatial research.'
),
(
    'Government of Canada Jobs',
    'https://www.canada.ca/en/services/jobs.html',
    'Government',
    'Canada',
    'North America',
    ARRAY['Jobs & Careers','Internships'],
    'en', 4, true, true, true,
    'Official Government of Canada jobs information.'
),

-- SOUTH AMERICA
(
    'Organization of American States',
    'https://www.oas.org/',
    'Regional Organisation',
    NULL,
    'South America',
    ARRAY['Jobs & Careers','Internships','Fellowships','Grants','Training'],
    'en', 4, true, true, true,
    'Regional organisation covering the Americas, including South America.'
),
(
    'CAPES Brazil',
    'https://www.gov.br/capes/',
    'Government Research Agency',
    'Brazil',
    'South America',
    ARRAY['Scholarships','Research','Fellowships','Grants'],
    'pt', 4, true, true, true,
    'Official Brazilian agency for higher education and research development.'
),

-- ASIA
(
    'ASEAN',
    'https://asean.org/',
    'Regional Organisation',
    NULL,
    'Asia',
    ARRAY['Jobs & Careers','Internships','Scholarships','Grants','Training','Conferences & Events'],
    'en', 4, true, true, true,
    'Official Association of Southeast Asian Nations portal.'
),
(
    'Asian Development Bank',
    'https://www.adb.org/',
    'Regional Development Bank',
    NULL,
    'Asia',
    ARRAY['Jobs & Careers','Internships','Grants','Research','Training'],
    'en', 4, true, true, true,
    'Official Asian Development Bank portal.'
),

-- MIDDLE EAST
(
    'Qatar Foundation',
    'https://www.qf.org.qa/',
    'Education and Research Foundation',
    'Qatar',
    'Middle East',
    ARRAY['Scholarships','Research','Fellowships','Training'],
    'en', 5, true, true, true,
    'Official Qatar Foundation portal; individual programmes require eligibility checks.'
),

-- OCEANIA
(
    'Australian Government Research Training Program',
    'https://www.education.gov.au/',
    'Government',
    'Australia',
    'Oceania',
    ARRAY['Scholarships','Research','Fellowships'],
    'en', 4, true, true, true,
    'Official Australian Government education portal; verify individual scholarship announcements.'
)

ON CONFLICT (website_url)
DO UPDATE SET
    name = EXCLUDED.name,
    source_type = EXCLUDED.source_type,
    country = EXCLUDED.country,
    region = EXCLUDED.region,
    opportunity_categories = EXCLUDED.opportunity_categories,
    language_code = EXCLUDED.language_code,
    priority = EXCLUDED.priority,
    source_notes = EXCLUDED.source_notes,
    updated_at = now();