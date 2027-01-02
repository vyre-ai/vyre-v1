// One tree out of the four things the product keeps apart: folders and files (files.*), connected drives (mounts.list) and lists (schema.types.list). Access is each read\x27s own answer.
import type { SurfaceData } from "../surface.ts";
import type { Front, Inside, Node } from "./queries.ts";

export interface FileIn { fileId: string; folderId?: string; name: string; kind?: string; updatedAt: number; updatedBy?: string; source?: { provider: string } }
export interface FolderIn { folderId: string; parentId?: string; name: string; fileCount: number; folderCount: number; updatedAt?: number; createdBy?: string; source?: { provider: string } }
export interface RootIn { key: string; title: string; folderId?: string; count: number; folderCount?: number }
export interface ListIn { key: string; plural: string; rowCount: number; system?: boolean; syncedFrom?: string }
export interface DriveIn { folderId: string; name: string; provider: string; state: string; kind?: string; mode?: string; localPath?: string }
export interface DatabaseIn { databaseId: string; name: string }
export interface TableIn { id: string; schema: string; name: string }
/** A page an agent published: its own folder holds its files, and Files shows the page instead of them. */
export interface SiteIn { siteId: string; name: string; updatedAt: number; folderId?: string }
export type Pages = ReadonlyMap<string, SiteIn>;
export interface PageIn { files?: FileIn[]; folders?: FolderIn[]; total?: number; next?: string }

/** A database\x27s id, as mounts.database_add makes it. */
export const isDatabase = (id: string): boolean => id.startsWith("mdb_") && !id.includes("|");
export const COMPANY_ID = "company";
export const COMPANY_NAME = "Company";

const pageNode = (s: SiteIn): Node => ({ kind: "page", id: s.siteId, name: s.name, at: s.updatedAt });

/** A folder opened from outside comes with its id only. */
export async function loadName(data: SurfaceData, folderId: string): Promise<string> {
  return (await get<{ folder: { name: string } }>(data, "files.place.folderName", { folderId })).folder.name;
}

/** The published pages the person may see, by the folder each keeps its files in. */
export async function loadPages(data: SurfaceData): Promise<Pages> {
  const r = await get<{ sites: SiteIn[] } | null>(data, "files.place.pages");
  return new Map((r?.sites ?? []).flatMap((s) => (s.folderId ? [[s.folderId, s] as const] : [])));
}

/** A page's folder, or a file inside it, is shown once, as the page. */
function asPages(nodes: readonly Node[], files: ReadonlyMap<string, string>, pages: Pages): Node[] {
  const seen = new Set<string>();
  return nodes.flatMap((n) => {
    const site = pages.get(n.kind === "folder" ? n.id : (files.get(n.id) ?? ""));
    if (!site) return [n];
    if (seen.has(site.siteId)) return [];
    seen.add(site.siteId);
    return [pageNode(site)];
  });
}
const folderOf = (files: readonly FileIn[]): Map<string, string> => new Map(files.flatMap((f) => (f.folderId ? [[f.fileId, f.folderId] as const] : [])));

const fileNode = (f: FileIn): Node => ({ kind: "file", id: f.fileId, name: f.name, at: f.updatedAt, ...(f.updatedBy ? { by: f.updatedBy } : {}), ...(f.kind ? { type: f.kind } : {}), ...(f.source ? { from: f.source.provider } : {}), ...(f.folderId ? { parent: f.folderId } : {}) });
const folderNode = (f: FolderIn): Node => ({
  kind: "folder",
  id: f.folderId,
  name: f.name,
  count: f.fileCount + f.folderCount,
  folders: f.folderCount,
  ...(f.updatedAt !== undefined ? { at: f.updatedAt } : {}),
  ...(f.createdBy ? { by: f.createdBy } : {}),
  ...(f.source ? { from: f.source.provider } : {}),
  ...(f.parentId ? { parent: f.parentId } : {}),
});
const listNode = (t: ListIn): Node => ({ kind: "list", id: t.key, name: t.plural, count: t.rowCount, ...(t.syncedFrom ? { from: t.syncedFrom } : {}) });
const driveNode = (d: DriveIn): Node => ({ kind: "drive", id: d.folderId, name: d.name, from: d.provider, ...(d.state === "failing" || d.state === "device_offline" ? { away: true } : {}) });

const databaseNode = (d: DatabaseIn): Node => ({ kind: "database", id: d.databaseId, name: d.name, from: "Database" });

/** Lists people work from. The product's own machinery (agents, envelopes, tasks) is not filed. */
const workLists = (r: { types: ListIn[] }): ListIn[] => r.types.filter((t) => t.system !== true);
/** Roots that are not folders of their own here: Projects is opened up, shared knowledge is inside Company, Knowledge is memory's two views. */
const NOT_A_PLACE = new Set(["projects", "shared_knowledge", "knowledge"]);
const byName = (a: Node, b: Node): number => a.name.localeCompare(b.name);
const get = async <T>(data: SurfaceData, q: string, input: unknown = {}): Promise<T> => (await data.get(q, input)) as T;

async function roots(data: SurfaceData): Promise<RootIn[]> {
  return (await get<{ roots: RootIn[] }>(data, "files.place.roots")).roots;
}

async function page(data: SurfaceData, folderId: string, pages: Pages, cursor?: string): Promise<Inside> {
  const p = await get<PageIn>(data, "files.place.folder", { folderId, ...(cursor ? { cursor } : {}) });
  const nodes = asPages([...(p.folders ?? []).map(folderNode), ...(p.files ?? []).map(fileNode)], folderOf(p.files ?? []), pages);
  return { nodes, total: p.total ?? nodes.length, ...(p.next ? { next: p.next } : {}) };
}

/**
 * The front. A project\x27s folder is a folder here, with no "Projects" step in between. "Company" holds the lists and the shared knowledge.
 * The other places show when they hold something; the person\x27s own files always do. The tree itself failing rejects; a failed side read is named in `missing`.
 */
export async function loadFront(data: SurfaceData): Promise<Front> {
  const missing: Front["missing"] = [];
  const part = async <T>(name: Front["missing"][number], read: Promise<T>, or: T): Promise<T> => {
    try {
      return await read;
    } catch (e) {
      // an older server has no such part at all: nothing to say and nothing to try again
      if (!(e as { code?: string }).code?.endsWith("unknown_capability")) missing.push(name); // said on the screen; the rest still draws
      return or;
    }
  };
  const all = await roots(data);
  const pages = await part("pages", loadPages(data), new Map());
  const projects = all.find((r) => r.key === "projects")?.folderId;
  const knowledge = all.find((r) => r.key === "shared_knowledge");
  const [changed, drives, databases, lists, made] = await Promise.all([
    part("changed", loadChanged(data, pages), []),
    part("drives", get<{ mounts: DriveIn[] }>(data, "files.place.drives").then((r) => r.mounts.map(driveNode)), []),
    part("databases", get<{ databases: DatabaseIn[] }>(data, "files.place.databases").then((r) => r.databases.map(databaseNode)), []),
    part("lists", get<{ types: ListIn[] }>(data, "files.place.lists").then(workLists), []),
    projects ? whole(data, projects, pages) : Promise.resolve<Inside>({ nodes: [], total: 0 }),
  ]);
  const mounted = new Set(drives.map((d) => d.id));
  const company: Node = { kind: "company", id: COMPANY_ID, name: COMPANY_NAME, count: lists.length + (knowledge?.count ?? 0) };
  const others = all
    .filter((r) => r.folderId !== undefined && !NOT_A_PLACE.has(r.key) && (r.key === "personal" || r.count > 0))
    .map((r): Node => ({ kind: "folder", id: r.folderId as string, name: r.title, count: r.count, fixed: true, ...(r.folderCount ? { folders: r.folderCount } : {}) }));
  const folders = [...made.nodes.filter((n) => n.kind === "folder" && !mounted.has(n.id)).sort(byName), company, ...others];
  const own = all.find((r) => r.key === "personal" && r.folderId !== undefined);
  return { changed, folders, drives: [...drives, ...databases].sort(byName), ...(own ? { home: { id: own.folderId as string, name: own.title } } : {}), missing };
}

/** What changed lately: the Space's files and the person's own. Not `files.recent`, which also counts a file that was only opened. */
async function loadChanged(data: SurfaceData, pages: Pages): Promise<Node[]> {
  const files = (await get<PageIn>(data, "files.place.changed")).files ?? [];
  return asPages(files.map(fileNode), folderOf(files), pages);
}

/** Every page of a folder. The front shows all the projects, not the first hundred. */
async function whole(data: SurfaceData, folderId: string, pages: Pages): Promise<Inside> {
  let at = await page(data, folderId, pages);
  const nodes = [...at.nodes];
  while (at.next) {
    at = await page(data, folderId, pages, at.next);
    nodes.push(...at.nodes);
  }
  return { nodes, total: at.total };
}

/** Find by name, anywhere the person may look. Each file says where it is; folders come first. */
export async function loadFind(data: SurfaceData, text: string): Promise<Node[]> {
  const q = text.trim();
  if (!q) return [];
  const [folders, hits] = await Promise.all([
    get<{ folders: (FolderIn & { path: string })[] }>(data, "files.place.findFolders", { q }),
    get<{ hits: { id: string; title: string; path?: string; updatedAt?: number }[] }>(data, "files.place.findFiles", { q }),
  ]);
  const where = (path: string | undefined): string | undefined => path?.split("/").filter(Boolean).slice(-2, -1)[0];
  return [
    ...folders.folders.map((f) => ({ ...folderNode(f), ...(where(f.path) ? { where: where(f.path) as string } : {}) })),
    ...hits.hits.map((h): Node => ({ kind: "file", id: h.id, name: h.title, ...(h.updatedAt !== undefined ? { at: h.updatedAt } : {}), ...(where(h.path) ? { where: where(h.path) as string } : {}) })),
  ];
}

/** The next page put after what is shown. What the folder said of itself on the first page stays. */
export function addPage(shown: Inside, more: Inside): Inside {
  const { next: _, ...first } = shown;
  return { ...first, nodes: [...shown.nodes, ...more.nodes], ...(more.next ? { next: more.next } : {}) };
}

/** A folder read again, at least as far as `had` things, so that nothing More brought in drops off the screen. */
export async function readAgain(data: SurfaceData, id: string, had: number): Promise<Inside> {
  let at = await loadInside(data, id);
  while (at.next && at.nodes.length < had) at = addPage(at, await loadInside(data, id, at.next));
  return at;
}

/** A folder that is live on someone\x27s computer is never copied here, so it lists nothing though it is not empty. The path is told only to the person whose computer it is. */
async function staysThere(data: SurfaceData, id: string): Promise<{ stays?: { path?: string } }> {
  const r = await get<{ mounts: DriveIn[] }>(data, "files.place.drives").catch(() => ({ mounts: [] })); // standard-ok: an unread list leaves the folder reading as it did
  const m = r.mounts.find((d) => d.folderId === id && d.kind === "local" && d.mode === "live_only");
  return m ? { stays: m.localPath ? { path: m.localPath } : {} } : {};
}

/** Open a folder, a drive or Company. Company is the lists first, then what is in shared knowledge. */
export async function loadInside(data: SurfaceData, id: string, cursor?: string): Promise<Inside> {
  if (isDatabase(id)) {
    const r = await get<{ tables: TableIn[] }>(data, "files.place.dbTables", { databaseId: id });
    const nodes = r.tables.map((t): Node => ({ kind: "dbtable", id: `${id}|${t.id}`, name: t.schema === "public" ? t.name : t.id }));
    return { nodes, total: nodes.length };
  }
  const pages = await loadPages(data).catch(() => new Map<string, SiteIn>()); // the folder still opens, with the files themselves
  if (id !== COMPANY_ID) {
    const inside = await page(data, id, pages, cursor);
    return cursor || inside.nodes.length ? inside : { ...inside, ...(await staysThere(data, id)) };
  }
  const knowledge = (await roots(data)).find((r) => r.key === "shared_knowledge")?.folderId;
  const [lists, shared] = await Promise.all([
    cursor ? Promise.resolve<ListIn[]>([]) : get<{ types: ListIn[] }>(data, "files.place.lists").then(workLists),
    knowledge ? page(data, knowledge, pages, cursor) : Promise.resolve<Inside>({ nodes: [], total: 0 }),
  ]);
  const own = lists.map(listNode).sort(byName);
  return { nodes: [...own, ...shared.nodes], total: own.length + shared.total, ...(shared.next ? { next: shared.next } : {}), ...(knowledge ? { into: knowledge } : {}) };
}
