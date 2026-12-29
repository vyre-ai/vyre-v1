// The live map of the Library: each name of queries.ts mapped to one capability of the product. A name with no map answers null (the Library leaves that part out) and is listed in GAPS.md.
// The Library mounts the data surface in place for tables and files, so these include the data surface's maps (data/live.ts).
import type { LiveMaps } from "../provider/types.ts";
import { maps as dataMaps, listedTable } from "../data/live.ts";
import type { Item, Touched } from "./queries.ts";

interface FileIn { fileId: string; name: string; updatedAt: number; updatedBy?: string; source?: { provider: string } }
interface TypeIn { system?: boolean; key: string; plural: string; syncedFrom?: string; rowCount: number }
interface AutomationIn { id: string; name: string; sentence?: string; ownerId?: string; updatedAt: number; lastRun?: { at: number } }
interface MeetingIn { id: string; title: string; startsAt: number; status: string; organizer?: string }
interface DocTemplateIn { fileId: string; name: string; fields: number; updatedAt: number }
interface AutoTemplateIn { key: string; title: string; summary?: string }

const who = (id?: string): { who?: string } => (id ? { who: id } : {});
const list = <T>(raw: unknown, key: string): T[] => {
  const v = (raw as Record<string, unknown> | null)?.[key];
  return Array.isArray(v) ? (v as T[]) : [];
};

const fileItems = (raw: unknown): Item[] =>
  list<FileIn>(raw, "files").map((f) => ({ k: "file", id: f.fileId, name: f.name, where: f.source?.provider ?? "This Space", ...who(f.updatedBy), m: 0, at: f.updatedAt }));

export const maps: LiveMaps = {
  get: {
    // the tables and places the Library opens in place read through the Library's own data
    ...dataMaps.get,
    "library.items.files": { cap: "files.recent", input: () => ({ limit: 40 }), out: fileItems },
    "library.items.tables": {
      cap: "schema.types.list",
      input: () => ({ section: "space" }),
      out: (raw): Item[] => list<TypeIn>(raw, "types").filter(listedTable).map((t) => ({ k: "data", id: t.key, name: t.plural, where: `${t.syncedFrom ?? "In this Space"}, ${t.rowCount.toLocaleString("en-US")} rows`, m: Infinity, kw: t.plural.toLowerCase() })),
    },
    "library.items.loops": {
      cap: "automations.list",
      input: () => ({}),
      out: (raw): Item[] => list<AutomationIn>(raw, "automations").map((a) => ({ k: "running", id: a.id, name: a.name, where: a.sentence ?? "", ...who(a.ownerId), m: 0, at: a.lastRun?.at ?? a.updatedAt })),
    },
    "library.items.calls": {
      cap: "meetings.list",
      input: () => ({}),
      out: (raw): Item[] => list<MeetingIn>(raw, "meetings").map((m) => ({ k: "calls", id: m.id, name: m.title, where: m.status === "scheduled" ? "Coming up" : m.status === "live" ? "Live now" : m.status === "canceled" ? "Canceled" : "Held", ...who(m.organizer), m: Infinity, ...(m.status === "ended" ? { at: m.startsAt } : {}) })),
    },
    "library.items.docs": {
      cap: "documents.templates.list",
      input: () => ({}),
      out: (raw): Item[] =>
        list<DocTemplateIn>(raw, "templates").map((d) => ({ k: "doc", id: d.fileId, name: d.name, blanks: `${d.fields} blanks`, m: 0, at: d.updatedAt, kw: "word template document", where: `Word template, fills ${d.fields} blanks` })),
    },
    "library.items.templates": {
      cap: "automations.templates.list",
      input: () => ({}),
      out: (raw): Item[] => list<AutoTemplateIn>(raw, "templates").map((t) => ({ k: "template", id: t.key, name: t.title, where: t.summary ?? "", runs: 0, fails: 0, m: Infinity, kw: "template loop" })),
    },
    "library.files.total": { cap: "files.list", input: () => ({ limit: 1 }), out: (raw) => (raw as { total?: number } | null)?.total ?? null },
    "library.places": { cap: "mounts.list", input: () => ({}), out: (raw) => list<unknown>(raw, "mounts").length },
    // the connectors in use: a service something is connected to, counted once however many accounts it has. Not the list of what could be connected.
    "library.conns": { cap: "connections.list", input: () => ({ whose: "all", limit: 500 }), out: (raw) => new Set(list<{ connector: string }>(raw, "connections").map((c) => c.connector)).size },
    // What the team touched today, by goal, needs a feed across kinds that carries the goal. Until then the stream is the recent files, in one group.
    "library.touched": {
      cap: "files.recent",
      input: () => ({ limit: 14 }),
      out: (raw): Touched => ({
        recent: true,
        projects: { files: "Recent files" },
        touched: list<FileIn>(raw, "files").map((f) => ({ p: "files", k: "file", id: f.fileId, name: f.name, what: f.source?.provider ?? "This Space", who: f.updatedBy ?? "", m: 0, at: f.updatedAt })),
      }),
    },
  },
  act: {
    ...dataMaps.act,
    "library.use-template": {
      cap: "automations.templates.use",
      input: (i) => ({ templateKey: (i as { id: string }).id, idempotencyKey: `use-template-${(i as { id: string }).id}-${crypto.randomUUID()}` }),
      out: () => ({ ok: true }),
    },
  },
};
