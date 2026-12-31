// What uses one item (ticket 329): the sites whose env names its handle and the Automations that send it somewhere.
// Both are read through the capabilities the person could call themselves, so nothing is named that they may not see.
import { rowsOf, str } from "../projections.ts";
import type { Row, VaultCtx } from "../projections.ts";

export interface ItemUse {
  id: string;
  name: string;
  kind: "site" | "automation";
}

const PAGES = 5;
type SiteList = { sites?: { siteId: string; name: string }[]; next?: string };
type EnvList = { entries?: { vaultName?: string }[] };
/** automations.key_hosts.list answers per host, with the names of the Automations the person can open. */
type KeyHosts = { hosts?: { usedBy?: string[] }[] };

const bare = (handle: string): string => handle.replace(/^#/, "").split(".")[0]!.toLowerCase();

async function sitesOf(ctx: VaultCtx, item: Row): Promise<ItemUse[]> {
  const handle = bare(str(item, "handle"));
  // Two items may share a handle, and which one a site gets depends on whose site it is: then no site is claimed for either.
  const same = rowsOf(ctx.db.all(`SELECT * FROM vault_meta`)).filter(
    (r) => (r["deleted_at"] === null || r["deleted_at"] === undefined) && bare(str(r, "handle")) === handle,
  );
  if (handle === "" || same.length !== 1) return [];
  const out: ItemUse[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    const list = (await ctx.call("sites.list", cursor ? { cursor } : {})) as SiteList;
    const sites = list.sites ?? [];
    const envs = await Promise.all(sites.map((s) => ctx.call("sites.env_list", { siteId: s.siteId }) as Promise<EnvList>));
    sites.forEach((s, i) => {
      if ((envs[i]?.entries ?? []).some((e) => bare(e.vaultName ?? "") === handle))
        out.push({ id: s.siteId, name: s.name, kind: "site" });
    });
    cursor = list.next;
    if (!cursor) break;
  }
  return out;
}

async function automationsOf(ctx: VaultCtx, item: Row): Promise<ItemUse[]> {
  const res = (await ctx.call("automations.key_hosts.list", { itemId: str(item, "id") })) as KeyHosts;
  // Names only: no id is answered, so the screen shows the name and nothing to press.
  const names = new Set((res.hosts ?? []).flatMap((h) => h.usedBy ?? []));
  return [...names].map((name) => ({ id: "", name, kind: "automation" as const }));
}

export async function itemUses(ctx: VaultCtx, item: Row): Promise<ItemUse[]> {
  const read = async (what: string, source: Promise<ItemUse[]>): Promise<ItemUse[]> =>
    source.catch((e: unknown) => {
      // A person who may not read sites or Automations still opens their key; that part is left out.
      ctx.log.warn("vault.item_uses not read", { what, cls: e instanceof Error ? e.name : "unknown" });
      return [];
    });
  const both = await Promise.all([read("sites", sitesOf(ctx, item)), read("automations", automationsOf(ctx, item))]);
  return both.flat().sort((a, b) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id));
}
