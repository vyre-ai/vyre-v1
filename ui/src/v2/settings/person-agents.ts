// People and their own agents, on the Team page, for an admin: one line per person (how many, what they spent against the cap), set the cap, pause all of them or let them run again.
// It draws no agent name and nothing an agent holds: the server sends counts only, and this part asks for nothing else.
import { money } from "../money.ts";
import { why } from "../why.ts";
import { esc as E } from "./esc.ts";
import { may, type Me } from "./may.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Person { personId: string; assistant: boolean; privateAgents: number; spendMonthMicros: number; capMicros?: number; paused: boolean }

const CAPS = [25, 50, 100, 200, 0];
const MICROS = 1_000_000;

export const mapsPersonAgents: Maps = {
  get: { "pag.list": { cap: "agents.people_summary" } },
  act: { "pag.pause": { cap: "agents.pause_person" } },
};

const what = (p: Person): string =>
  [p.assistant ? "Chief of Staff" : "", p.privateAgents ? `${p.privateAgents} private agent${p.privateAgents === 1 ? "" : "s"}` : ""].filter(Boolean).join(" + ") || "No agents";

function make(c: Part): Own {
  const { ask, act, redraw, L, pw, btn } = c;
  let me: Me | null = null, people: Person[] | null = null, names = new Map<string, string>();
  let open = "", confirm = "", note = "", busy = false;

  async function read(): Promise<void> {
    const soft = (q: string, i?: unknown) => ask(q, i).catch(() => null);
    me = (await soft("settings.whoami")) as Me | null;
    if (!may(me, "agents.manage")) { redraw(); return; }
    const [list, all] = await Promise.all([soft("pag.list", {}), soft("settings.people")]);
    people = (list?.people as Person[] | undefined) ?? null;
    names = new Map(((all?.principals ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
    redraw();
  }

  async function change(failed: string, name: string, input: Record<string, unknown>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { await act(name, input); confirm = ""; open = ""; } catch (e) { note = `${failed} ${why(e)}`; }
    busy = false;
    await read();
  }

  function row(p: Person): string {
    const i = `data-id="${E(p.personId)}"`;
    const name = E(names.get(p.personId) ?? "Someone");
    const cap = p.capMicros ? `of ${money(p.capMicros / MICROS)}` : "with no cap";
    let out = L(`${name}. ${pw(p.paused ? "Let them run" : "Pause all", p.paused ? "pag-resume" : "pag-ask", i, "q")}${may(me, "ai.spend") ? ` ${pw("Set a cap", "pag-open", i, "q")}` : ""}`);
    out += L(`${p.paused ? "Paused. " : ""}${what(p)}. ${money(p.spendMonthMicros / MICROS)} this month ${cap}.`, "g");
    if (confirm === p.personId)
      out += L(`Pause every agent of ${name}? ${name} is told that an admin paused them, and it is written in the audit log. ${btn("Pause all", "pag-pause", i, "pri")} ${pw("Keep them running", "pag-keep", "", "q")}`);
    if (open === p.personId)
      out += L(`Most they may spend in a month: ${CAPS.map((n) => pw(n ? money(n) : "No cap", "pag-cap", `data-id="${E(`${p.personId}|${n}`)}"`, "q")).join(", ")}.`);
    return out;
  }

  return {
    load: read,
    html() {
      if (!may(me, "agents.manage")) return "";
      const head = `<p class="vs-sub">People and their own agents</p>`;
      if (!people) return head + L(`This could not be read. ${pw("Try again", "pag-retry", "", "q")}`, "g");
      return head + (people.length ? people.map(row).join("") : L("Nobody has an agent of their own yet.", "g"))
        + L("A Chief of Staff and private agents are never named here, and an admin cannot open, read or change them.", "g")
        + (note ? L(E(note)) : "");
    },
    press(name, arg) {
      const [id = "", amount = ""] = arg.split("|");
      if (name === "retry") void read();
      else if (name === "ask") { confirm = id; open = ""; note = ""; redraw(); }
      else if (name === "keep") { confirm = ""; redraw(); }
      else if (name === "open") { open = open === id ? "" : id; confirm = ""; note = ""; redraw(); }
      else if (name === "pause") void change("Not paused.", "pag.pause", { personId: id, paused: true });
      else if (name === "resume") void change("Still paused.", "pag.pause", { personId: id, paused: false });
      else if (name === "cap") void change("The cap was not saved.", "settings.spend-caps", { scope: "person", scopeId: id, caps: Number(amount) ? { monthMicros: Number(amount) * MICROS } : {} });
    },
    input() {},
  };
}

export const partPersonAgents: OwnDef = { page: "members", prefix: "pag", make };
