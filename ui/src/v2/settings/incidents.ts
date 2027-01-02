// Incidents, on the Audit log page, for whoever looks after them: what went wrong with an AI answer or a limit, its notes, and resolving one with a note saying what was done.
// An incident can carry an agent's id, and that agent may be a person's own: ids are drawn as "an agent" and never looked up.
import { why } from "../why.ts";
import { esc as E } from "./esc.ts";
import { may, type Me } from "./may.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Incident {
  incidentId: string; kind: string; title: string; state: "open" | "assigned" | "resolved";
  openedAt: number; resolvedAt?: number; notes: { by: string; at: number; text: string }[];
}

const KINDS: Record<string, string> = {
  label_denied: "Sensitive data was refused", scrub_miss: "A secret was not hidden", runaway_spend: "Spend ran away",
  repeated_failure: "Failed again and again", person_report: "A person reported it", other: "Other",
};

export const mapsIncidents: Maps = {
  get: { "inc.list": { cap: "engine.incidents.list", input: (i) => (i && typeof i === "object" ? (i as Record<string, unknown>) : {}) } },
  act: { "inc.resolve": { cap: "engine.incident.resolve" } },
};

const noIds = (text: string): string => text.replace(/\bagt_[A-Za-z0-9_-]+/g, "an agent");

function make(c: Part): Own {
  const { ask, act, redraw, fmtAt, L, pw, btn, inp } = c;
  let me: Me | null = null, list: Incident[] | null = null, total = 0, names = new Map<string, string>();
  let done = false, open = "", typed = "", note = "", busy = false;

  async function read(): Promise<void> {
    const soft = (q: string, i?: unknown) => ask(q, i).catch(() => null);
    me = (await soft("settings.whoami")) as Me | null;
    if (!may(me, "ai.incidents")) { redraw(); return; }
    const [got, people] = await Promise.all([soft("inc.list", { state: done ? ["resolved"] : ["open", "assigned"], limit: 100 }), soft("settings.people")]);
    list = (got?.incidents as Incident[] | undefined) ?? null;
    total = Number(got?.total ?? 0);
    names = new Map(((people?.principals ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
    redraw();
  }

  async function resolve(id: string): Promise<void> {
    if (busy) return;
    if (!typed.trim()) { note = "Say what was done first."; redraw(); return; }
    busy = true; note = ""; redraw();
    try { await act("inc.resolve", { incidentId: id, note: typed.trim() }); typed = ""; open = ""; } catch (e) { note = `Not resolved. ${why(e)}`; }
    busy = false;
    await read();
  }

  const who = (by: string): string => names.get(by) ?? (by.startsWith("agt_") ? "An agent" : by.startsWith("usr_") ? "Someone" : "Vyre");

  function inside(i: Incident): string {
    let out = i.notes.map((n) => L(`${E(who(n.by))}, ${fmtAt(n.at)}: ${E(noIds(n.text))}`, "g")).join("") || L("No notes yet.", "g");
    if (i.state !== "resolved") out += L(`${inp("inc-note", "What was done", typed)} ${btn("Resolve", "inc-resolve", `data-id="${E(i.incidentId)}"`, "pri")}`) + (note ? L(E(note)) : "");
    return `<div class="vs-d">${out}</div>`;
  }

  function row(i: Incident): string {
    const shown = open === i.incidentId;
    const when = i.resolvedAt ? `Resolved ${fmtAt(i.resolvedAt)}` : `Opened ${fmtAt(i.openedAt)}`;
    return L(`${pw(E(noIds(i.title)), "inc-open", `data-id="${E(i.incidentId)}" aria-expanded="${shown}"`, shown ? "on" : "")} <span class="vs-g">${KINDS[i.kind] ?? "Other"}. ${when}.</span>`)
      + (shown ? inside(i) : "");
  }

  return {
    load: read,
    html() {
      if (!may(me, "ai.incidents")) return "";
      const head = `<p class="vs-sub">Incidents</p>`;
      if (!list) return head + L(`Incidents could not be read. ${pw("Try again", "inc-retry", "", "q")}`, "g");
      let out = head + (list.length ? list.map(row).join("") : L(done ? "Nothing resolved yet." : "Nothing open.", "g"));
      if (total > list.length) out += L(`Showing ${list.length} of ${total}.`, "g");
      return out + L(pw(done ? "Show the open ones" : "Show resolved ones", "inc-which", "", "q"));
    },
    press(name, id) {
      if (name === "retry") void read();
      else if (name === "open") { open = open === id ? "" : id; typed = ""; note = ""; redraw(); }
      else if (name === "which") { done = !done; open = ""; note = ""; void read(); }
      else if (name === "resolve") void resolve(id);
    },
    input(key, value) { if (key === "note") typed = value; },
  };
}

export const partIncidents: OwnDef = { page: "audit", prefix: "inc", make };
