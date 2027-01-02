// Check access: pick a person or an agent and a thing, and see the server's answer with each step.
import { esc as E } from "./esc.ts";
import { permissions } from "../../../../generated/permissions.ts";
import { kindWord, type Named, type Person } from "./access-check-data.ts";
import type { Shared } from "./access-check-pick.ts";
import type { Part } from "./own-parts.ts";

interface Decision { effect: string; reason: string; steps: { ok: boolean; text: string }[] }

const KINDS = ["folder", "project", "channel", "file", "record", "agent", "automation", "vault_item"].map((k) => [k, kindWord(k)] as const);
const LEVELS = [["view", "See"], ["use", "Use"], ["edit", "Edit"], ["manage", "Manage"]] as const;
const PERMS = [{ id: "none", name: "Only opening it" }, ...permissions.map((p) => ({ id: p.key, name: p.title }))];
const EFFECT: Record<string, string> = { allow: "Allowed.", deny: "Not allowed.", hold: "Needs approval first." };

export function makeAsk(c: Part, shared: Shared, people: () => readonly Person[] | null) {
  const { ask, redraw, L, btn } = c;
  let who = "", forId = "", kind = "folder", thing = "", level = "view", perm = "none";
  let things: Named[] | null = null, out: Decision | null = null, asked = 0, waiting = false, failed = "";

  /** An answer belongs to the question that was asked: any change drops it. */
  function changed(): void { asked++; out = null; failed = ""; waiting = false; redraw(); }

  async function readThings(): Promise<void> {
    const mine = kind;
    const got = await ask("chk.things", { type: mine }).catch(() => null);
    if (mine === kind) { things = got ?? null; redraw(); }
  }

  const person = () => people()?.find((p) => p.id === who);

  async function check(): Promise<void> {
    const p = person();
    const actingFor = p?.kind === "agent" ? people()?.find((x) => x.id === forId) : undefined;
    if (!p || !thing || (p.kind === "agent" && !actingFor)) { changed(); failed = "Choose who, and what they would open, first."; redraw(); return; }
    changed();
    const mine = asked;
    waiting = true; redraw();
    const got = await ask("chk.check", {
      principal: { kind: p.kind, id: p.id },
      ...(actingFor ? { actingFor: { kind: "person", id: actingFor.id } } : {}),
      resource: { type: kind, id: thing },
      action: { level, ...(perm === "none" ? {} : { perm }) },
    }).catch(() => null);
    if (mine !== asked) return;
    waiting = false;
    if (got?.decision) out = got.decision as Decision; else failed = "That could not be checked.";
    redraw();
  }

  function html(): string {
    const everyone = people();
    let h = '<p class="vs-sub">Can someone open something?</p>';
    h += shared.chooser("who", "Who", everyone, who, "nobody yet");
    if (person()?.kind === "agent") h += shared.chooser("for", "Working for", everyone?.filter((p) => p.kind === "person") ?? null, forId, "nobody yet");
    h += L(`Kind of thing: ${shared.choices("chk-kind", KINDS, kind)}.`);
    h += shared.chooser("thing", "Which one", things, thing, "none yet");
    h += L(`To: ${shared.choices("chk-level", LEVELS, level)}.`);
    h += shared.chooser("perm", "Action", PERMS, perm, "");
    h += L(btn("Check", "chk-go", "", "pri"));
    if (waiting) h += L("Checking.", "g");
    if (failed) h += L(E(failed));
    if (!out) return h;
    h += L(`<b>${E(EFFECT[out.effect] ?? out.effect)}</b> ${E(out.reason.replace(/_/g, " "))}`);
    return h + out.steps.map((x) => L(`${x.ok ? "Yes" : "No"}: ${E(x.text)}`, "g")).join("");
  }

  return {
    load: () => readThings(),
    html,
    picked(slot: string, id: string): boolean {
      if (slot === "who") { who = id; forId = ""; } else if (slot === "for") forId = id; else if (slot === "thing") thing = id; else if (slot === "perm") perm = id; else return false;
      changed();
      return true;
    },
    press(name: string, id: string): boolean {
      if (name === "kind") { kind = id; thing = ""; things = null; changed(); void readThings(); }
      else if (name === "level") { level = id; changed(); }
      else if (name === "go") void check();
      else return false;
      return true;
    },
  };
}
