// What the Library reads when it mounts: one list for each kind, a few totals, what was touched and the records a document can be filled from.
// A query the product cannot answer yet comes back null (or fails) and is read as not known: no rows and no number. Nothing is invented.
import type { SurfaceCtx } from "../surface.ts";
import type { Counts, Index, Item, KindId, Touch, Touched } from "./queries.ts";

export const KIND_IDS: KindId[] = ["files", "tables", "loops", "apps", "learned", "vault", "skills", "calls", "mail", "sessions", "templates", "emails", "docs"];

export interface Loaded {
  index: Index;
  counts: Counts;
  touched: Touched;
  records: string[];
  unlisted: KindId[]; // the kinds whose list was not read: not the same as empty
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
  const unlisted: KindId[] = [];
  const lists = await Promise.all(KIND_IDS.map(async (k) => {
    const v = await ask(`library.items.${k}`);
    if (Array.isArray(v)) return (v as Item[]).map(timed);
    unlisted.push(k);
    return [];
  }));
  const index = Object.fromEntries(KIND_IDS.map((k, i) => [k, lists[i] ?? []])) as Index;
  const [total, places, conns, space, touchedRaw, recordsRaw] = await Promise.all([ask("library.files.total"), ask("library.places"), ask("library.conns"), ask("library.space"), ask("library.touched"), ask("library.records")]);
  const num = (v: unknown): number | null => (typeof v === "number" ? v : null);
  const listed = (k: KindId): number | null => (unlisted.includes(k) ? null : index[k].length);
  const sessions = index.sessions;
  const counts: Counts = {
    space: typeof space === "string" ? space : "This Space",
    files: num(total),
    places: num(places),
    tables: listed("tables"),
    loops: listed("loops"),
    apps: listed("apps"),
    learned: listed("learned"),
    keys: listed("vault"),
    skills: listed("skills"),
    conns: num(conns),
    calls: listed("calls"),
    sessions: unlisted.includes("sessions") ? null : sessions.reduce((n, s) => n + (s.cc ?? 0) + (s.cx ?? 0), 0),
    folders: listed("sessions"),
    templates: listed("templates"),
    emails: listed("emails"),
    docs: listed("docs"),
  };
  const t = touchedRaw as Touched | null;
  const touched: Touched = t && Array.isArray(t.touched) ? { projects: t.projects, touched: t.touched.map((x: Touch) => timed(x)), ...(t.recent ? { recent: true as const } : {}) } : { projects: {}, touched: [] };
  return { index, counts, touched, records: Array.isArray(recordsRaw) ? (recordsRaw as string[]) : [], unlisted };
}
