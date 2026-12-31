// What uses one item (ticket 329): the sites whose env names its handle, those sites' projects and the Automations that send it somewhere.
// Both are read through the capabilities the person could call themselves, so nothing is named that they may not see.
import { rowsOf, str } from "../projections.ts";
import type { Row, VaultCtx } from "../projections.ts";

export interface ItemUse {
  id: string;
  name: string;
  kind: "site" | "automation" | "project";
}

const PAGES = 5;
const DEPTH = 8;
type Site = { siteId: string; name: string; folderId?: string; repoFolderId?: string };
type SiteList = { sites?: Site[]; next?: string };
type ProjectList = { projects?: { projectId: string; title: string; folderId: string }[]; next?: string };
type Folder = { folder?: { parentId?: string } };
type EnvList = { entries?: { vaultName?: string }[] };
/** automations.key_hosts.list answers per host, with the names of the Automations the person can open. */
type KeyHosts = { hosts?: { usedBy?: string[] }[] };

export const bare = (handle: string): string => handle.replace(/^#/, "").split(".")[0]!.toLowerCase();

async function sitesOf(ctx: VaultCtx, item: Row): Promise<Site[]> {
  const handle = bare(str(item, "handle"));
  // Two items may share a handle, and which one a site gets depends on whose site it is: then no site is claimed for either.
  const same = rowsOf(ctx.db.all(`SELECT * FROM vault_meta`)).filter(
    (r) => (r["deleted_at"] === null || r["deleted_at"] === undefined) && bare(str(r, "handle")) === handle,
  );
  return handle === "" || same.length !== 1 ? [] : sitesNaming(ctx, handle);
}

/** The sites this person may see whose env vars name the handle. */
export async function sitesNaming(ctx: VaultCtx, handle: string): Promise<Site[]> {
  const out: Site[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    const list = (await ctx.call("sites.list", cursor ? { cursor } : {})) as SiteList;
    const sites = list.sites ?? [];
    const envs = await Promise.all(sites.map((s) => ctx.call("sites.env_list", { siteId: s.siteId }) as Promise<EnvList>));
    sites.forEach((s, i) => {
      if ((envs[i]?.entries ?? []).some((e) => bare(e.vaultName ?? "") === handle))
        out.push(s);
    });
    cursor = list.next;
    if (!cursor) break;
  }
  return out;
}

/** A site has no project field: it is in the project whose folder holds one of its folders. projects.list and files.folder.get answer only what this person may see. */
async function projectsOf(ctx: VaultCtx, sites: Site[]): Promise<ItemUse[]> {
  const inFolder = new Map<string, ItemUse>();
  let cursor: string | undefined;
  for (let page = 0; page < PAGES && sites.length > 0; page++) {
    const list = (await ctx.call("projects.list", cursor ? { cursor } : {})) as ProjectList;
    for (const p of list.projects ?? []) inFolder.set(p.folderId, { id: p.projectId, name: p.title, kind: "project" });
    cursor = list.next;
    if (!cursor) break;
  }
  if (inFolder.size === 0) return [];
  const found = new Map<string, ItemUse>();
  for (const start of sites.flatMap((s) => [s.folderId, s.repoFolderId])) {
    let at = start;
    for (let up = 0; at && up < DEPTH; up++) {
      const project = inFolder.get(at);
      if (project) {
        found.set(project.id, project);
        break;
      }
      // A folder this person may not open ends the walk: nothing above it is claimed.
      at = await ctx.call("files.folder.get", { folderId: at }).then((r) => (r as Folder).folder?.parentId, () => undefined);
    }
  }
  return [...found.values()];
}

async function automationsOf(ctx: VaultCtx, item: Row): Promise<ItemUse[]> {
  const res = (await ctx.call("automations.key_hosts.list", { itemId: str(item, "id") })) as KeyHosts;
  // Names only: no id is answered, so the screen shows the name and nothing to press.
  const names = new Set((res.hosts ?? []).flatMap((h) => h.usedBy ?? []));
  return [...names].map((name) => ({ id: "", name, kind: "automation" as const }));
}

export async function itemUses(ctx: VaultCtx, item: Row): Promise<ItemUse[]> {
  const read = async <T>(what: string, source: Promise<T[]>): Promise<T[]> =>
    source.catch((e: unknown) => {
      // A person who may not read sites, projects or Automations still opens their key; that part is left out.
      ctx.log.warn("vault.item_uses not read", { what, cls: e instanceof Error ? e.name : "unknown" });
      return [];
    });
  const sites = read("sites", sitesOf(ctx, item));
  const all = await Promise.all([
    sites.then((found) => found.map((s): ItemUse => ({ id: s.siteId, name: s.name, kind: "site" }))),
    sites.then((found) => read("projects", projectsOf(ctx, found))),
    read("automations", automationsOf(ctx, item)),
  ]);
  return all.flat().sort((a, b) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id));
}
