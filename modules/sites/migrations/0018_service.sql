-- a site that points at a service on this server (host:port, approved by an admin), opened by Vyre's own sign-in on a host of its own (lib/service-host.ts)
ALTER TABLE sites_site ADD COLUMN service TEXT;
