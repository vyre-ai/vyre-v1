// Gathers one row for its page. Every part is read as the person looking, so what they may not open is simply not there.
import { DataError } from "../provider/types.ts";
import type { SurfaceData } from "../surface.ts";

export type Actor = "person" | "agent" | "outside" | "app";
export interface RowEvent {
  at: number;
  who: string;
  actorId: string;
  kind: Actor;
  text: string;
  open?: { kind: string; id: string };
}
export interface Fact {
  name: string;
  value: string;
  source: string;
  outside: boolean;
}
export interface RowPage {
  title: string;
  list: { id: string; name: string } | null;
  keeper: { id: string; name: string; agent: boolean } | null;
  next: string[];
  facts: Fact[];
  events: RowEvent[];
  /** Something could not be read for a reason that is not access. */
  partly: boolean;
  /** Whether words can be left on this row. */
  writable: boolean;
  /** Agents that were written to and have not answered. */
  replying: string[];
  /** What goes back further than the page read. */
  cut: string[];
}

type Obj = Record<string, unknown>;
type Reader = Pick<SurfaceData, "get">;

/** What this person may not see, or what is not there: the two are never told apart. */
export const HIDDEN = /^(permission\.|validation\.not_found)/;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayWords = (at: number, now: number): string => {
  const d = new Date(at);
  return `${d.getDate()} ${MON[d.getMonth()]}${d.getFullYear() === new Date(now).getFullYear() ? "" : ` ${d.getFullYear()}`}`;
};

/** A stranger acts through a form or a link, under a code of their own. */
const STRANGER = /(^|[:/])(act_anon|anon|link)/;
/** How many pages of one list are read before the page says there is more. */
const PAGES = 5;

const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);
/** The code of what a value points at: a plain id, a link ({ urn }) or a person ({ actor }). Empty for an ordinary value. */
const refOf = (v: unknown): string => {
  if (typeof v === "string") return RECORD.test(v) || /^(usr|agt)_/.test(v) ? v : "";
  const o = obj(v);
  if (str(o["urn"])) return str(o["urn"]).split("/").pop() ?? "";
  return str(obj(o["actor"])["id"]);
};
/** A row\u0027s own code, which is never shown. */
const RECORD = /^rec_[A-Za-z0-9]+$/;
const idIn = (v: string): string => /(usr|agt)_[A-Za-z0-9]+/.exec(v)?.[0] ?? "";

const words = (v: unknown, names: Map<string, string>): string => {
  if (v === null || v === undefined || v === "") return "";
  const ref = refOf(v);
  if (ref) return names.get(ref) ?? (RECORD.test(ref) ? "" : ref.startsWith("agt_") ? "An agent" : "Someone");
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((x) => words(x, names)).filter(Boolean).join(", ");
  if (typeof v === "object") return obj(v)["masked"] ? "Hidden" : str(obj(v)["name"]) || str(obj(v)["title"]) || JSON.stringify(v);
  return String(v);
};

const FACT_FROM: Record<string, string> = { person: "Typed by", agent: "Written by", form: "From a form", automation: "Set by an automation", sync: "Read from another app", import: "Brought in by an import" };

/** `now` is the surface\u0027s own clock: a day of another year says its year. */
export async function loadRow(data: Reader, id: string, now = 0): Promise<RowPage> {
  const page: RowPage = { title: "", list: null, keeper: null, next: [], facts: [], events: [], partly: false, writable: false, replying: [], cut: [] };
  const part = async (q: string, input?: unknown): Promise<unknown> => {
    try {
      return await data.get(q, input);
    } catch (e) {
      if (!(e instanceof DataError && HIDDEN.test(e.code ?? ""))) page.partly = true;
      return null;
    }
  };
  /** A list that comes a page at a time, read to its end or to the limit, and then said to be cut. */
  const all = async (q: string, key: string, input: Obj, after: string, what: string): Promise<Obj[]> => {
    const rows: Obj[] = [];
    let next: unknown;
    for (let i = 0; i < PAGES; i++) {
      const got = obj(await part(q, { ...input, ...(next === undefined ? {} : { [after]: next }) }));
      rows.push(...list(got[key]));
      next = got["next"];
      if (next === undefined || next === null) return rows;
    }
    page.cut.push(what);
    return rows;
  };
  const [head = "", ...rest] = id.split("~");
  if (head === "db") return databaseRow(data, page, rest);

  const recordId = rest.join("~");
  // an old link to a row that is in no list this person can read
  if (!head) throw new DataError("This is not here, or you may not see it.", "validation.not_found");
  const target = { type: head, recordId };
  // the row itself is not a part: without it there is no page
  const record = obj(await data.get("data.row.record", target));
  const [type, people, agents, activity, threads, tasks, comments, mail] = await Promise.all([
    part("data.row.type", { id: head }),
    part("data.row.people"),
    part("data.row.agents"),
    all("data.row.activity", "entries", target, "before", "changes"),
    all("data.row.threads", "threads", target, "cursor", "talks"),
    all("data.row.tasks", "tasks", target, "cursor", "tasks"),
    part("data.row.comments", target),
    head === "contact" ? all("data.row.mail", "items", target, "cursor", "mail and calls") : [],
  ]);
  const names = new Map<string, string>([...list(people), ...list(agents)].map((p) => [str(p["id"]), str(p["name"])]));
  const actor = (raw: string): { who: string; actorId: string; kind: Actor } => {
    const a = idIn(raw);
    if (a) return { who: names.get(a) ?? (a.startsWith("agt_") ? "An agent" : "Someone"), actorId: a, kind: a.startsWith("agt_") ? "agent" : "person" };
    if (raw === "form" || STRANGER.test(raw)) return { who: "A visitor", actorId: "", kind: "outside" };
    return { who: "Vyre", actorId: "", kind: "app" };
  };

  const t = obj(type);
  const fields = list(t["fields"]);
  const values = obj(record["fields"]);
  const titleKey = str(t["titleField"]) || "name";
  page.title = words(values[titleKey], names) || "No name";
  page.list = t["key"] ? { id: head, name: str(t["plural"]) } : null;
  page.writable = true;

  const ownerKey = str(t["ownerField"]) || "owner";
  const owner = idIn(refOf(values[ownerKey]));
  if (owner && names.has(owner)) page.keeper = { id: owner, name: names.get(owner)!, agent: owner.startsWith("agt_") };

  const titles = new Map(fields.map((f) => [str(f["key"]), str(f["title"])]));
  // a field that points at another row shows that row\u0027s name; a row the person may not open is left out altogether
  const linked = new Map(fields.flatMap((f) => (str(obj(f["options"])["target"]) ? [[str(f["key"]), str(obj(f["options"])["target"])] as const] : [])));
  const refsIn = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map(refOf).filter((r) => RECORD.test(r));
  const wanted = new Map<string, string>();
  for (const [key, to] of linked) for (const r of refsIn(values[key])) wanted.set(r, to);
  for (const e of activity) {
    const to = linked.get(str(e["field"]));
    if (to) for (const r of [...refsIn(e["from"]), ...refsIn(e["to"])]) wanted.set(r, to);
  }
  await Promise.all(
    [...wanted].map(async ([other, target]) => {
      const got = obj(await part("data.row.record", { type: target, recordId: other }));
      const values = obj(got["fields"]);
      if (got["fields"]) names.set(other, str(values["name"]) || str(values["title"]) || "No name");
    }),
  );
  const shown = fields.filter((f) => str(f["key"]) !== titleKey && words(values[str(f["key"])], names) !== "");
  // the title is not a fact, but a form that asked only for a name is told apart by it
  const titled = fields.some((f) => str(f["key"]) === titleKey) && words(values[titleKey], names) !== "";
  const sources: Obj[] = titled ? [obj(await part("data.row.source", { ...target, field: titleKey }))] : [];
  page.facts = await Promise.all(
    shown.map(async (f): Promise<Fact> => {
      const key = str(f["key"]);
      const s = obj(await part("data.row.source", { ...target, field: key }));
      sources.push(s);
      const kind = str(s["kind"]);
      const by = kind === "person" || kind === "agent" ? ` ${actor(str(s["actor"])).who}` : "";
      const source = kind ? `${FACT_FROM[kind] ?? "Added"}${by}, ${dayWords(num(s["at"]), now)}${s["state"] === "needs_review" ? ", waiting for a yes" : ""}` : "";
      return { name: str(f["title"]), value: words(values[key], names), source, outside: ["form", "sync", "import"].includes(kind) };
    }),
  );

  // a form is written by the host on the sender\u0027s behalf: its values say so, and the history follows them
  const formed = sources.filter((s) => str(s["kind"]) === "form").map((s) => num(s["at"]));
  for (const e of activity) {
    // a change that only points at rows this person may not open would show that they exist
    const gone = str(e["kind"]) === "unlinked" || e["to"] === null || e["to"] === undefined;
    const points = linked.has(str(e["field"])) ? refsIn(gone ? e["from"] : e["to"]) : [];
    if (points.length && !points.some((r) => names.has(r))) continue;
    const field = titles.get(str(e["field"])) ?? str(e["field"]);
    const to = words(e["to"], names);
    const what: Record<string, string> = {
      created: "added this",
      edited: to ? `changed ${field} to ${to}` : e["to"] !== null && e["to"] !== undefined && e["to"] !== "" ? `changed ${field}` : `cleared ${field}`,
      stage: `moved it to ${to}`,
      linked: `linked ${field}`,
      unlinked: `unlinked ${field}`,
      removed: "removed this",
      restored: "brought this back",
      synced: to ? `updated ${field} to ${to} from another app` : `cleared ${field} from another app`,
    };
    const sent = !idIn(str(e["actor"])) && formed.some((at) => Math.abs(at - num(e["at"])) <= 10_000);
    const by = sent ? { who: "A visitor", actorId: "", kind: "outside" as const } : actor(str(e["actor"]));
    page.events.push({ at: num(e["at"]), ...by, text: what[str(e["kind"])] ?? "changed this" });
  }
  for (const th of threads) {
    if (th["listed"] === false) continue; // an inner chat, such as the one an agent answers a note in
    const at = num(th["lastMessageAt"]) || num(th["createdAt"]);
    const starter = str(th["starter"]);
    const by = starter ? actor(starter) : { who: "", actorId: "", kind: "person" as const };
    page.events.push({ at, ...by, text: `Talk: ${str(th["title"]) || "no title"}`, open: { kind: "chat", id: str(th["threadId"]) } });
  }
  for (const c of list(comments)) {
    page.events.push({ at: num(c["at"]), ...actor(str(c["by"])), text: str(c["text"]) });
    for (const a of Array.isArray(c["replying"]) ? (c["replying"] as string[]) : []) page.replying.push(names.get(a) ?? "An agent");
  }
  const noun: Record<string, string> = { email: "Mail", sms: "Text", call: "Call", meeting: "Meeting", note: "Note" };
  /** Who sent what went out from here. Only mail says who; an agent that sent for a person is said to be an agent. */
  const sender = async (m: Obj): Promise<{ who: string; actorId: string; kind: Actor }> => {
    const kind = str(m["kind"]);
    if (m["direction"] === "in") return { who: "From outside", actorId: "", kind: "outside" };
    if (kind === "meeting") return { who: "Calendar", actorId: "", kind: "app" };
    const by = kind === "email" ? obj(obj(await part("data.row.sent", { messageId: str(m["id"]) }))["sentBy"]) : {};
    const sent = str(by["id"]);
    if (str(by["kind"]) === "agent") {
      if (sent.startsWith("agt_")) return actor(sent);
      return { who: names.has(sent) ? `An agent for ${names.get(sent)}` : "An agent", actorId: "", kind: "agent" };
    }
    // a person's id under an automation or a service says for whom it went, not who sent it
    const machine = str(by["kind"]) === "automation" || str(by["kind"]) === "service";
    if (machine && sent.startsWith("usr_")) {
      if (str(by["kind"]) === "service") return { who: "Sent by us", actorId: "", kind: "app" };
      return { who: names.has(sent) ? `An automation for ${names.get(sent)}` : "An automation", actorId: "", kind: "app" };
    }
    if (idIn(sent)) return actor(sent);
    return { who: kind === "call" ? "Called by us" : "Sent by us", actorId: "", kind: "app" };
  };
  page.events.push(
    ...(await Promise.all(
      mail
        .filter((m) => str(m["kind"]) !== "record_chip")
        .map(async (m): Promise<RowEvent> => ({ at: num(m["at"]), ...(await sender(m)), text: `${noun[str(m["kind"])] ?? "Message"}: ${str(m["title"]) || str(m["preview"]) || "no subject"}` })),
    )),
  );
  page.events.sort((a, b) => a.at - b.at);

  const open = tasks.filter((k) => !["done", "canceled", "declined", "expired", "skipped"].includes(str(k["state"])));
  page.next = open.sort((a, b) => (num(a["due"]) || Infinity) - (num(b["due"]) || Infinity)).map((k) => str(k["title"]));
  if (!page.next.length) {
    const planned = words(values["next_step"] ?? values["next"], names);
    if (planned) page.next = [planned];
  }
  return page;
}

/** A row of a connected database: what is in it now. Vyre keeps no history of it. */
async function databaseRow(data: Reader, page: RowPage, rest: string[]): Promise<RowPage> {
  const [databaseId = "", offset = "0", key = "", ...table] = rest;
  const got = obj(await data.get("data.row.db", { databaseId, table: table.join("~"), offset: Number(offset) }));
  const columns = list(got["columns"]);
  const row = (Array.isArray(got["rows"]) ? (got["rows"][0] as unknown[]) : undefined) ?? [];
  if (!row.length) throw new DataError("This row is not there any more. Open it from the table again.", "validation.not_found");
  const keyAt = Math.max(0, columns.findIndex((c) => c["key"] === true));
  // rows are read by place, so a row added meanwhile would show a different one under the same press
  if (key && encodeURIComponent(words(row[keyAt], new Map())) !== key) throw new DataError("The table changed. Open this row from the table again.", "validation.precondition_failed");
  page.title = words(row[keyAt], new Map()) || "No name";
  page.facts = columns.map((c, i) => ({ name: str(c["name"]), value: words(row[i], new Map()), source: "Read from the database just now", outside: true }));
  return page;
}
