// Exceptions: who differs from their role, adding one, and removing one.
import { holdsRole } from "./holds-role.ts";
import { pairsFor } from "../../../../lib/own-pairs.ts";
import { permissions } from "../../../../generated/permissions.ts";
import { esc as E } from "./esc.ts";
import type { Exception, Named, Person } from "./access-check-data.ts";
import type { Shared } from "./access-check-pick.ts";
import type { Part } from "./own-parts.ts";

const AREAS: Record<string, string> = { chats: "Chats and channels", agents: "Agents and computers", automations: "Automations", records: "Records, projects and meetings", files: "Files", vault: "Vault", comms: "Calendar, Inbox and sending", sites: "Sites", apps: "Forms and booking pages", ai: "AI models and spend", kits: "Kits", runs: "Runs", terminal: "Terminals", server: "Servers", space: "Console, members and access" };
const WHAT = [...Object.entries(AREAS).map(([id, name]) => ({ id: `area/${id}`, name: `All of ${name}` })), ...permissions.map((p) => ({ id: `perm/${p.key}`, name: p.title }))];
const EFFECTS: Record<string, string> = { allow: "Allowed", own: "Own only", ask: "Ask an admin", deny: "Not allowed" };
const title = (key: string): string => permissions.find((p) => p.key === key)?.title ?? key;

function what(e: Exception): string {
  if (e.area) return `All of ${AREAS[e.area] ?? e.area}`;
  const keys = [...e.perms, ...e.own];
  const pairs = e.effect === "own" ? pairsFor({ perms: keys }) : [];
  return pairs.length ? pairs.map((p) => p.title).join(", ") : keys.map(title).join(", ");
}

export function makeExceptions(c: Part, shared: Shared, people: () => readonly Person[] | null) {
  const { ask, redraw, nonce, fmtAt, L, pw, btn, inp } = c;
  let rows: Exception[] | null = null, groups: Named[] | null = null, adding = false, sure = "";
  const blank = () => ({ kind: "person", who: "", what: "", effect: "deny", until: "", why: "" });
  let f = blank();

  async function load(): Promise<void> {
    rows = (await ask("chk.exceptions").catch(() => null)) ?? null;
    if (rows) groups = (await ask("chk.groups").catch(() => null)) ?? null;
    redraw();
  }

  const selected = () => (f.what.startsWith("area/") ? { area: f.what.slice(5) } : { perms: [f.what.slice(5)] });
  /** An Owner is never restricted, so is not offered. */
  const subjects = (): readonly Named[] | null => (f.kind === "group" ? groups : people()?.filter((p) => p.kind === "person" && p.active && !holdsRole(p.roles, "owner")) ?? null);

  function effects(): [string, string][] {
    const guest = f.kind === "person" && people()?.find((p) => p.id === f.who)?.roles.includes("rol_guest");
    const own = f.what !== "" && pairsFor(selected()).length > 0;
    return Object.entries(EFFECTS).filter(([id]) => (id !== "own" || own) && (id !== "ask" || !guest));
  }

  /** The end of that day here, or 0 for words that are no date. */
  function endOf(day: string): number {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim());
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59).getTime() : 0;
  }

  function save(): void {
    const until = endOf(f.until);
    if (!f.who || !f.what) shared.s.note = "Choose who it is for, and what it is about.";
    else if (f.until.trim() && !until) shared.s.note = "Write the end date as year, month and day, like 2027-03-31.";
    else {
      void shared.run("The exception was not saved.", "chk.set", { subject: { kind: f.kind, id: f.who }, ...selected(), effect: f.effect, ...(until ? { until } : {}), ...(f.why.trim() ? { why: f.why.trim() } : {}), idempotencyKey: nonce() }, async () => {
        if (!shared.s.note) { adding = false; f = blank(); }
        await load();
      });
      return;
    }
    redraw();
  }

  function form(): string {
    let h = L(`For: ${shared.choices("chk-ex-kind", [["person", "a person"], ["group", "a group"]], f.kind)}.`);
    h += shared.chooser("exwho", "Person or group", subjects(), f.who, "nobody yet");
    h += shared.chooser("exwhat", "About", WHAT, f.what, "nothing yet");
    h += L(`Make it: ${shared.choices("chk-ex-effect", effects(), f.effect)}.`);
    h += L(`Ends on, if it should end: ${inp("chk-until", "2027-03-31", f.until, "date")}`);
    h += L(`Why: ${inp("chk-why", "A short reason", f.why)}`);
    return h + L(`${btn("Save exception", "chk-ex-save", "", "pri")} ${pw("Cancel", "chk-ex-add", "", "q")}`);
  }

  function line(e: Exception): string {
    const who = e.who ? (e.group ? `The group ${e.who}` : e.who) : e.group ? "A group" : "Someone";
    let h = L(`${E(who)}: ${E(what(e))}. ${E(EFFECTS[e.effect] ?? e.effect)}.`);
    h += L(`Set${e.by ? ` by ${E(e.by)}` : ""} ${E(fmtAt(e.at))}${e.until ? `, until ${E(fmtAt(e.until))}` : ""}.${e.why ? ` ${E(e.why)}` : ""}`, "g");
    if (sure !== e.id) return h + L(pw("Remove", "chk-ex-ask", `data-id="${E(e.id)}"`, "q"));
    return h + L(`Their role decides again at once. ${btn("Remove exception", "chk-ex-remove", `data-id="${E(e.id)}"`, "pri")} ${pw("Keep it", "chk-ex-ask", "", "q")}`);
  }

  function html(): string {
    if (!rows) return "";
    let h = '<p class="vs-sub">Exceptions to roles</p>';
    h += rows.length ? rows.map(line).join("") : L("No exceptions. Everyone has what their role gives.", "g");
    return h + (adding ? form() : L(pw("Add an exception", "chk-ex-add")));
  }

  return {
    load,
    html,
    readable: () => rows !== null,
    picked(slot: string, id: string): boolean {
      if (slot === "exwho") f.who = id; else if (slot === "exwhat") f.what = id; else return false;
      if (!effects().some(([e]) => e === f.effect)) f.effect = "deny";
      redraw();
      return true;
    },
    press(name: string, id: string): boolean {
      if (name === "ex-add") { adding = !adding; f = blank(); shared.s.note = ""; redraw(); }
      else if (name === "ex-kind") { f.kind = id; f.who = ""; f.effect = "deny"; redraw(); }
      else if (name === "ex-effect") { f.effect = id; redraw(); }
      else if (name === "ex-save") save();
      else if (name === "ex-ask") { sure = id; redraw(); }
      else if (name === "ex-remove") { sure = ""; void shared.run("It was not removed.", "chk.remove", { exceptionId: id }, load); }
      else return false;
      return true;
    },
    input(key: string, value: string): void { if (key === "until") f.until = value; else if (key === "why") f.why = value; },
  };
}
