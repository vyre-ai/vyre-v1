// The live map of the Share window: each name is one capability of the product.
import type { LiveMaps } from "../provider/types.ts";

interface Spaces {
  spaces?: { name: string; active: boolean }[];
}

export const maps: LiveMaps = {
  get: {
    "share.of": { cap: "access.shares_of", input: (i) => ({ resource: (i as { resource: unknown }).resource }) },
    "share.people": { cap: "access.principals.list", input: () => ({ status: "active", limit: 500 }) },
    "share.me": { cap: "identity.whoami", input: () => ({}) },
    "share.space": { cap: "spaces.mine", input: () => ({}), out: (a) => (a as Spaces | null)?.spaces?.find((s) => s.active)?.name ?? "" },
  },
  act: {
    "share.add": { cap: "access.share" },
    "share.remove": { cap: "access.unshare" },
  },
};
