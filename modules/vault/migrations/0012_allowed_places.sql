-- vault: the places other than a header a key may stand in (query:NAME, json:A.B, form:NAME), set by a person only. A sandbox's proxy fills a placeholder only there (sandbox/src/egress-secrets.ts). No value lives here.
ALTER TABLE vault_item_shape ADD COLUMN "places" TEXT NOT NULL DEFAULT '[]';
