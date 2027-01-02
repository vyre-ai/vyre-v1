// Defaults for new agents, on the Team page, for an admin: what a new agent starts with, whether existing agents get it too, try it and apply it, and the changes waiting for a yes.
// The starting files themselves are edited in Files, in the folder "Agent template".
import { why } from "../why.ts";
import type { LiveMap } from "../provider/types.ts";
import { esc as E } from "./esc.ts";
import { may, type Me } from "./may.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

type Mode = "suggest" | "new_only" | "off";
interface Template { version: number; files: string[]; mode: Mode; agents: number }
interface Plan { agents: number; foldersAdded: number; filesAdded: number; suggestions: number; widening: number }
interface Suggestion { suggestionId: string; agentId: string; file: string; diff: string; reason?: string; widening: boolean }
interface Agent { agentId: string; name: string }
type Scope = { scope: "all" } | { scope: "one"; agentId: string };

const MODES: [Mode, string][] = [["suggest", "Also suggest changes to agents you have"], ["new_only", "New agents only"], ["off", "Off"]];
const passing = (cap: string): LiveMap => ({ cap, input: (i) => (i && typeof i === "object" ? (i as Record<string, unknown>) : {}) });
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

export const mapsAgentDefaults: Maps = {
  get: { "adef.template": passing("agents.template.get"), "adef.preview": passing("agents.template.preview"), "adef.waiting": passing("agents.suggestions.list"), "adef.agents": passing("agents.list") },
  act: {
    "adef.mode": { cap: "settings.set_space" },
    "adef.apply": { cap: "agents.template.apply" },
    "adef.accept": { cap: "agents.suggestion.accept" },
    "adef.dismiss": { cap: "agents.suggestion.dismiss" },
  },
};

function make(c: Part): Own {
  const { ask, act, redraw, L, pw, btn } = c;
  let me: Me | null = null, template: Template | null = null, waiting: Suggestion[] = [], agents: Agent[] = [];
  let plan: (Plan & { for: Scope }) | null = null, picking = false, look = "", note = "", busy = false;

  const shown = (): boolean => may(me, "agents.manage") || may(me, "policy.manage");

  async function read(): Promise<void> {
    const soft = (q: string, i?: unknown) => ask(q, i).catch(() => null);
    me = (await soft("settings.whoami")) as Me | null;
    if (!shown()) { redraw(); return; }
    const [t, w, a] = await Promise.all([soft("adef.template", {}), soft("adef.waiting", { state: ["open"], limit: 100 }), soft("adef.agents", {})]);
    template = t?.files ? (t as unknown as Template) : null;
    waiting = (w?.suggestions ?? []) as Suggestion[];
    agents = (a?.agents ?? []) as Agent[];
    redraw();
  }

  async function run(failed: string, go: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { await go(); } catch (e) { note = `${failed} ${why(e)}`; }
    busy = false;
    await read();
  }

  const preview = (scope: Scope): Promise<void> => run("It could not be worked out.", async () => {
    picking = false;
    plan = { ...((await ask("adef.preview", scope)) as unknown as Plan), for: scope };
  });

  const nameOf = (id: string): string => agents.find((a) => a.agentId === id)?.name ?? "an agent";

  function planned(p: Plan & { for: Scope }): string {
    const who = p.for.scope === "one" ? nameOf(p.for.agentId) : count(p.agents, "agent");
    const more = p.widening ? ` ${count(p.widening, "change")} would give an agent more room and needs an admin to allow it.` : "";
    return L(`For ${E(who)}: ${count(p.foldersAdded, "folder")} and ${count(p.filesAdded, "file")} added, ${count(p.suggestions, "change")} to look at.${more} Nothing is removed.`)
      + L(`${btn("Apply", "adef-apply", "", "pri")} ${pw("Cancel", "adef-cancel", "", "q")}`);
  }

  function trying(t: Template): string {
    if (!may(me, "agents.manage") || t.mode === "off") return "";
    if (plan) return planned(plan);
    if (picking) return L(`Try it on: ${agents.map((a) => pw(E(a.name), "adef-one", `data-id="${E(a.agentId)}"`, "q")).join(", ")}. ${pw("Cancel", "adef-cancel", "", "q")}`);
    const all = t.mode === "suggest" ? `${pw("See what would change for all", "adef-all", "", "q")} ` : "";
    return agents.length ? L(`${all}${pw("Try it on one agent", "adef-pick", "", "q")}`) : "";
  }

  function change(s: Suggestion): string {
    const i = `data-id="${E(s.suggestionId)}"`;
    let out = L(`${E(s.file)} of ${E(nameOf(s.agentId))}${s.reason ? `: ${E(s.reason)}` : ""}. ${pw(look === s.suggestionId ? "Close" : "Look", "adef-look", i, "q")}`);
    if (look !== s.suggestionId) return out;
    out += s.diff.split("\n").map((line) => L(E(line), "g")).join("");
    if (s.widening) out += L("This gives the agent more room.");
    return out + (may(me, "agents.manage") ? L(`${btn("Allow", "adef-accept", i, "pri")} ${pw("Do not allow", "adef-dismiss", i, "q")}`) : "");
  }

  function body(t: Template): string {
    const modes = may(me, "policy.manage")
      ? MODES.map(([m, label]) => pw(label, "adef-mode", `data-id="${m}" aria-pressed="${m === t.mode}"`, m === t.mode ? "" : "q")).join(", ")
      : MODES.find(([m]) => m === t.mode)?.[1] ?? "";
    let out = L(`A new agent starts with ${t.files.length ? E(t.files.join(", ")) : "no files"}.`);
    out += L("To change these, edit the folder Agent template in Files.", "g");
    out += L(`${modes}.`);
    out += trying(t);
    if (waiting.length) out += L("Changes waiting for a yes", "g") + waiting.map(change).join("");
    return out;
  }

  return {
    load: read,
    html() {
      if (!shown()) return "";
      const head = `<p class="vs-sub">Defaults for new agents</p>`;
      if (!template) return head + L(`This could not be read. ${pw("Try again", "adef-retry", "", "q")}`, "g");
      return head + body(template) + (note ? L(E(note)) : "");
    },
    press(name, id) {
      if (name === "retry") void read();
      else if (name === "look") { look = look === id ? "" : id; note = ""; redraw(); }
      else if (name === "pick") { picking = true; redraw(); }
      else if (name === "cancel") { picking = false; plan = null; note = ""; redraw(); }
      else if (name === "all") void preview({ scope: "all" });
      else if (name === "one") void preview({ scope: "one", agentId: id });
      else if (name === "mode") void run("Not saved.", async () => { await act("adef.mode", { key: "agents.template_mode", value: id }); plan = null; });
      else if (name === "apply" && plan) {
        const scope = plan.for;
        void run("Not applied.", async () => { await act("adef.apply", scope); plan = null; note = "Applied."; });
      } else if (name === "accept") void run("Not allowed.", async () => { await act("adef.accept", { suggestionId: id }); });
      else if (name === "dismiss") void run("Not dismissed.", async () => { await act("adef.dismiss", { suggestionId: id }); });
    },
    input() {},
  };
}

export const partAgentDefaults: OwnDef = { page: "members", prefix: "adef", make };
