-- the short name of a service site: its host is <the Space's name>-<slug>.vyre.run (lib/service-host.ts); one per site, unique among the Space's sites
ALTER TABLE sites_site ADD COLUMN service_slug TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS sites_site__service_slug ON sites_site (service_slug) WHERE service_slug IS NOT NULL AND deleted_at IS NULL;
