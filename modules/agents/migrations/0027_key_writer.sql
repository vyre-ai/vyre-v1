-- A shared app connection keeps which of the keys it names its writer could change (guard #vdaxhzvy). Someone else using it is sent only those, or a key already approved for the address.
ALTER TABLE "agents_mcp_connections" ADD COLUMN "writer_keys_json" TEXT NOT NULL DEFAULT '[]';
-- The same for plugin options and a personal skill setup (a Space skill keeps its own beside its setup).
ALTER TABLE "agents_plugins" ADD COLUMN "writer_keys_json" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "agents_skill_own" ADD COLUMN "writer_keys_json" TEXT NOT NULL DEFAULT '[]';
