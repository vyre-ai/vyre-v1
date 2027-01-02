// The audit log on its page: search, one kind of entry at a time, one entry with what changed, what happened with it, check the log, save it to Files.
// A person who may not read the log gets "".
import { auditSentence } from "../../../../lib/words/audit.ts";
import type { LiveCall, LiveMap } from "../provider/types.ts";
import { esc as E } from "./esc.ts";
import { principalNames } from "./principal-names.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

const KINDS: readonly [string, string][] = [["admin", "Admin actions"], ["change", "Changes"], ["sensitive", "Sensitive reads"], ["deny", "Denied"], ["erase", "Erasures"], ["sign_in", "Sign-ins"]];
const kindName = (k: string): string => KINDS.find((x) => x[0] === k)?.[1] ?? k;

interface Ref { kind?: string; type?: string; id: string }
interface Raw { id: string; at: number; actor: Ref; onBehalfOf?: Ref; action: string; resource?: Ref; class: string; before?: unknown; after?: unknown; traceId: string }
interface Line { id: string; at: number; title: string; kind: string; traceId: string }
interface Entry extends Line { before: string[]; after: string[]; agent: string }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});

/** The people and agents these entries name. An id nobody has a name for is left out of the sentence, never shown. */
const names = (call: LiveCall | undefined, rows: readonly Raw[]): Promise<Map<string, string>> =>
  principalNames(call, rows.flatMap((r) => [r.actor.id, r.onBehalfOf?.id ?? "", r.resource?.type === "agent" ? r.resource.id : ""]));

/** Who an entry is by, when no name is on the list: Vyre itself (the server own services), or somebody who had not signed in yet, which is how the Space is claimed. */
function unnamed(r: Raw): string {
  if (r.actor.kind === "service") return "Vyre";
  if (!r.actor.id.startsWith("act_anon_")) return "Someone";
  return r.action === "identity.claim_owner" && obj(r.after)["outcome"] === "allow" ? "The first owner" : "Someone not signed in";
}

function line(r: Raw, name: Map<string, string>): Line {
  const what = r.resource ? name.get(r.resource.id) : undefined;
  const title = auditSentence({
    actor: name.get(r.actor.id) ?? unnamed(r),
    action: r.action,
    ...(what ? { resource: what } : {}),
    ...(r.onBehalfOf ? { onBehalfOf: name.get(r.onBehalfOf.id) ?? "Someone" } : {}),
  });
  return { id: r.id, at: r.at, title, kind: r.class, traceId: r.traceId };
}

/** A value from before or after as lines a person reads. Secret values are never in the log. */
function said(v: unknown): string[] {
  if (v === undefined) return [];
  if (v === null || typeof v !== "object") return [String(v)];
  return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${x !== null && typeof x === "object" ? JSON.stringify(x) : String(x)}`);
}

const list: LiveMap = {
  cap: "audit.list",
  input: (i) => ({ ...Object.fromEntries(["q", "class", "traceId", "cursor"].flatMap((k) => (obj(i)[k] ? [[k, obj(i)[k]]] : []))), limit: 50 }),
  out: async (a, _i, _also, call) => {
    const rows = (obj(a)["rows"] as Raw[] | undefined) ?? [];
    const name = await names(call, rows);
    return { rows: rows.map((r) => line(r, name)), next: obj(a)["next"] ?? "", total: obj(a)["total"] };
  },
};

const one: LiveMap = {
  cap: "audit.get",
  input: (i) => ({ auditId: String(obj(i)["id"] ?? "") }),
  out: async (a, _i, _also, call): Promise<Entry | null> => {
    const r = obj(a)["row"] as Raw | undefined;
    if (!r) return null;
    const name = await names(call, [r]);
    // an agent line says which agent, its id, the setup grant when it used one, and the trace (owner, 3 Nov)
    const setup = obj(r.after)["reason"] === "setup_grant";
    const agent = r.actor.kind !== "agent" ? "" : [name.get(r.actor.id) ?? "An agent", r.actor.id, ...(setup ? ["under the setup grant"] : []), `trace ${r.traceId}`].join(" · ");
    return { ...line(r, name), before: said(r.before), after: said(r.after), agent };
  },
};

export const mapsAuditLog: Maps = {
  get: { "audit.lines": list, "audit.entry": one },
  act: {
    "audit.check": { cap: "audit.verify", input: () => ({}) },
    "audit.save": { cap: "audit.export" },
  },
};

const why = (e: unknown): string => String(obj(e)["message"] ?? "").trim();

function make(c: Part): Own {
  const { ask, act, redraw, fmtAt, L, pw, btn, inp } = c;
  let rows: Line[] | null = null, next = "", total: number | undefined, entry: Entry | null = null, read = false, asked = 0;
  const f = { q: "", kind: "", trace: "", open: "", note: "", busy: false };

  const query = (cursor = ""): Record<string, unknown> => ({ ...(f.q.trim() ? { q: f.q.trim() } : {}), ...(f.kind ? { class: f.kind } : {}), ...(f.trace ? { traceId: f.trace } : {}), ...(cursor ? { cursor } : {}) });

  /** Reads the first page again, or the next one. A slow answer to an older question is dropped. */
  async function load(more = false): Promise<void> {
    const mine = ++asked;
    const page = await ask("audit.lines", query(more ? next : "")).catch(() => null);
    if (mine !== asked) return;
    read = true;
    if (!page?.rows) { if (more) f.note = "The older entries could not be loaded."; else rows = null; redraw(); return; }
    rows = more ? [...(rows ?? []), ...page.rows] : page.rows;
    next = String(page.next ?? "");
    total = typeof page.total === "number" ? page.total : total;
    redraw();
  }

  /** Changes what is shown and reads it. */
  function filter(change: Partial<typeof f>): void {
    Object.assign(f, { open: "", note: "" }, change);
    entry = null; rows = null; total = undefined; read = false; redraw();
    void load();
  }

  async function show(id: string): Promise<void> {
    if (f.open === id) { f.open = ""; entry = null; redraw(); return; }
    f.open = id; entry = null; redraw();
    const got = await ask("audit.entry", { id }).catch(() => null);
    if (f.open !== id) return;
    if (got) entry = got as Entry; else { f.open = ""; f.note = "That entry could not be opened."; }
    redraw();
  }

  async function run(failed: string, go: () => Promise<string>): Promise<void> {
    if (f.busy) return;
    f.busy = true; f.note = ""; redraw();
    try { f.note = await go(); } catch (e) { f.note = `${failed} ${why(e)}`.trim(); }
    f.busy = false; redraw();
  }

  function detail(): string {
    if (!entry) return L("Opening the entry.", "g");
    let h = L(`${E(kindName(entry.kind))}. ${E(fmtAt(entry.at))}.`, "g");
    if (entry.agent) h += L(E(entry.agent), "g");
    if (entry.before.length) h += L("Before", "g") + entry.before.map((x) => L(E(x))).join("");
    if (entry.after.length) h += L("After", "g") + entry.after.map((x) => L(E(x))).join("");
    h += L(`Reference: ${E(entry.id)}`, "g");
    h += L(pw("Show what happened with it", "aud-trace", `data-id="${E(entry.traceId)}"`, "q"));
    return `<div class="vs-d">${h}</div>`;
  }

  function html(): string {
    // nothing is drawn for somebody who may not read the log
    if (read && !rows) return "";
    const kinds = KINDS.map(([k, name]) => pw(name, "aud-kind", `data-id="${k}" aria-pressed="${f.kind === k}"`, f.kind === k ? "on" : "q")).join(", ");
    let h = L(`${inp("aud-q", "Search the log", f.q)} ${btn("Search", "aud-search")}`);
    h += L(`Only: ${kinds}.`);
    if (f.q.trim() || f.kind || f.trace) h += L(`${f.trace ? "Showing what happened together. " : ""}${pw("Show everything", "aud-all")}`);
    h += L(`${pw("Check the log", "aud-check")} ${pw("Save to Files", "aud-save", "", "q")}`);
    if (f.note) h += L(E(f.note));
    if (!rows) return h + L("Reading the log.", "g");
    if (!rows.length) return h + L("Nothing matches.", "g");
    if (total !== undefined) h += L(`${total.toLocaleString("en-GB")} ${total === 1 ? "entry" : "entries"}.`, "g");
    h += rows.map((r) => L(`${pw(E(r.title), "aud-open", `data-id="${E(r.id)}" aria-expanded="${f.open === r.id}"`, "q")} ${E(fmtAt(r.at))}`, "g") + (f.open === r.id ? detail() : "")).join("");
    if (next) h += L(pw("Show older entries", "aud-more"));
    return h;
  }

  return {
    load: () => load(),
    html,
    press(name, id) {
      if (name === "kind") filter({ kind: f.kind === id ? "" : id, trace: "" });
      else if (name === "search") filter({});
      else if (name === "trace") filter({ trace: id, q: "", kind: "" });
      else if (name === "all") filter({ q: "", kind: "", trace: "" });
      else if (name === "open") void show(id);
      else if (name === "more") void load(true);
      else if (name === "check") void run("The log was not checked.", async () => {
        const r = obj(await act("audit.check", {}));
        if (r["ok"] === true) return `The log is whole: ${Number(r["checked"]).toLocaleString("en-GB")} entries checked.`;
        if (r["ok"] === false) return `Something in the log was changed after it was written, at entry number ${String(r["firstBadSeq"] ?? "unknown")}.`;
        throw new Error("");
      });
      else if (name === "save") void run("Nothing was saved.", async () => {
        const r = obj(await act("audit.save", f.kind ? { class: f.kind } : {}));
        if (typeof r["rows"] !== "number") throw new Error("");
        return `Saved ${r["rows"].toLocaleString("en-GB")} ${f.kind ? kindName(f.kind).toLowerCase() : "entries"} to your Files.`;
      });
    },
    input(key, value) { if (key === "q") f.q = value; },
  };
}

export const partAuditLog: OwnDef = { page: "audit", prefix: "aud", make };
