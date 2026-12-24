// What the Library reads when it mounts: one list for each kind, a few totals, what was touched and the records a document can be filled from.
// A query the product cannot answer yet comes back null (or fails) and is read as nothing: no list, a zero. Nothing is invented.
import type { SurfaceCtx } from "../surface.ts";
import type { Counts, Index, Item, KindId, Touch, Touched } from "./queries.ts";

export const KIND_IDS: KindId[] = ["files", "tables", "loops", "apps", "learned", "vault", "skills", "calls", "mail", "sessions", "templates", "emails", "docs"];

export interface Loaded {
  index: Index;
  counts: Counts;
  touched: Touched;
  records: string[];
}

const minutesSince = (now: number, at: number): number => Math.max(0, Math.round((now - at) / 60000));

export async function loadLibrary(ctx: SurfaceCtx): Promise<Loaded> {
  const ask = async (q: string): Promise<unknown> => {
    try {
      return await ctx.data.get(q, {});
    } catch {
      return null; // a read that fails leaves that part out; the rest still draws
    }
  };
  const now = ctx.now();
  const timed = <T extends { m: number; at?: number }>(x: T): T => (x.at === undefined ? x : { ...x, m: minutesSince(now, x.at) });
  const lists = await Promise.all(KIND_IDS.map(async (k) => {
    const v = await ask(`library.items.${k}`);
    return Array.isArray(v) ? (v as Item[]).map(timed) : [];
  }));
  const index = Object.fromEntries(KIND_IDS.map((k, i) => [k, lists[i] ?? []])) as Index;
  const [total, places, conns, space, touchedRaw, recordsRaw] = await Promise.all([ask("library.files.total"), ask("library.places"), ask("library.conns"), ask("library.space"), ask("library.touched"), ask("library.records")]);
  const num = (v: unknown, or: number): number => (typeof v === "number" ? v : or);
  const sessions = index.sessions;
  const counts: Counts = {
    space: typeof space === "string" ? space : "This Space",
    files: num(total, index.files.length),
    places: num(places, 0),
    tables: index.tables.length,
    loops: index.loops.length,
    apps: index.apps.length,
    learned: index.learned.length,
    keys: index.vault.length,
    skills: index.skills.length,
    conns: num(conns, 0),
    calls: index.calls.length,
    sessions: sessions.reduce((n, s) => n + (s.cc ?? 0) + (s.cx ?? 0), 0),
    folders: sessions.length,
    templates: index.templates.length,
    emails: index.emails.length,
    docs: index.docs.length,
  };
  const t = touchedRaw as Touched | null;
  const touched: Touched = t && Array.isArray(t.touched) ? { projects: t.projects, touched: t.touched.map((x: Touch) => timed(x)) } : { projects: {}, touched: [] };
  return { index, counts, touched, records: Array.isArray(recordsRaw) ? (recordsRaw as string[]) : [] };
}
