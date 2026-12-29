// What makes the tree look like things: who made each one and a small picture of it. All of it is extra: a read that fails leaves the plain name.
import type { SurfaceData } from "../surface.ts";
import { loadInside } from "./place.ts";
import type { Peek } from "./preview.ts";
import type { Node } from "./queries.ts";
import type { Person } from "./view.ts";

const AT_ONCE = 8;
const TEXT_LIKE = new Set(["text", "markdown", "document", "code"]);

async function each<T>(items: readonly T[], run: (x: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const worker = async (): Promise<void> => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await run(x).catch(() => undefined); // standard-ok: one missing picture, the rest still draw
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, worker));
}

/** Agents by the product's own list, people by the Space's principals. */
export async function loadPeople(data: SurfaceData): Promise<Map<string, Person>> {
  const [agents, principals, me] = await Promise.all(
    ["files.place.agents", "session.principals", "session.me"].map((q) => data.get(q).catch(() => null)), // standard-ok: with no names, no faces are drawn
  );
  const out = new Map<string, Person>();
  if (Array.isArray(principals)) for (const p of principals as { id: string; name: string; kind?: string }[]) out.set(p.id, { name: p.name, agent: p.kind === "agent" });
  const own = me as { id?: string; name?: string } | null;
  if (own?.id && !out.has(own.id)) out.set(own.id, { name: own.name ?? "You", agent: false });
  for (const a of (agents as { agents?: { id: string; name: string }[] } | null)?.agents ?? []) out.set(a.id, { name: a.name, agent: true });
  return out;
}

/** The two newest files of each folder, for the pictures that peek out of it. Returns all of them. */
export async function loadInsidePictures(data: SurfaceData, folders: readonly Node[], into: Map<string, Node[]>, again = false): Promise<Node[]> {
  await each(
    folders.filter((f) => f.kind === "folder" && f.count !== 0 && (again || !into.has(f.id))),
    async (f) => {
      const files = (await loadInside(data, f.id)).nodes.filter((n) => n.kind === "file");
      into.set(f.id, files.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, 2));
    },
  );
  return folders.flatMap((f) => into.get(f.id) ?? []);
}

/** A picture from the product where it has one, else the first lines of a text file. True when anything was added. */
export async function loadPeeks(data: SurfaceData, nodes: readonly Node[], into: Map<string, Peek>, blobUrl?: (path: string) => Promise<string>): Promise<boolean> {
  const files = nodes.filter((n) => n.kind === "file" && (!into.has(n.id) || into.get(n.id)?.at !== n.at));
  if (!files.length) return false;
  let added = false;
  const keep = (n: Node, peek: Peek): void => {
    into.set(n.id, { ...peek, ...(n.at === undefined ? {} : { at: n.at }) });
    added = true;
  };
  const fresh = (n: Node): boolean => into.has(n.id) && into.get(n.id)?.at === n.at;
  const thumbs = (await data.get("files.place.thumbs", { fileIds: files.map((n) => n.id) }).catch(() => null)) as { items?: { fileId: string; ready: boolean; url?: string }[] } | null; // standard-ok: no thumbnails, text still shows
  await each(
    (thumbs?.items ?? []).filter((t) => t.ready && t.url),
    async (t) => {
      const n = files.find((f) => f.id === t.fileId);
      if (blobUrl && n) keep(n, { url: await blobUrl(t.url as string) });
    },
  );
  await each(
    files.filter((n) => !fresh(n) && (n.type === undefined || TEXT_LIKE.has(n.type))),
    async (n) => {
      const r = (await data.get("files.place.text", { fileId: n.id })) as { text?: string } | null;
      if (typeof r?.text === "string") keep(n, { text: r.text.slice(0, 600) });
    },
  );
  return added;
}
