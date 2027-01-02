// Hooks on the Approvals page, for an admin: the rules that run before or after something an agent does. Whether agents may add their own, what stopped or failed lately, every hook of the Space
// and of its agents (pause, remove with Undo, stop an always-allow), and adding one for the whole Space. A person's private agents are never listed.
import { holdsRole } from "./holds-role.ts";
import { ACTION_CHOICES, ACTION_EVENTS, allowedWords, matcherFor } from "../../../../lib/hooks.ts";
import type { LiveMap } from "../provider/types.ts";
import { esc as E } from "./esc.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Hook {
  id: string; scope: string; event: string; kind: string; line: string; paused: boolean; canChange: boolean;
  agentId?: string; threadId?: string; matcher?: string; timeoutSec?: number; helpers?: unknown; spec?: unknown;
  madeBy: string; madeByKind?: string; createdAt: number;
  allowed?: { id: string; what: string; review?: string }[];
}
interface Run { hookId: string; outcome: string; detail?: string; at: number }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const why = (e: unknown): string => String(obj(e)["message"] ?? "").trim();

const DAY_MS = 24 * 60 * 60 * 1000;
const RUNS_LIMIT = 200;
const BAD: Record<string, string> = { blocked: "Stopped something", error: "Did not run", timeout: "Took too long" };
const LAST: Record<string, string> = { blocked: "stopped one", error: "failed", timeout: "ran out of time" };
const WHEN: Record<string, string> = {
  "session.start": "When a session starts",
  "prompt.submit": "Before each message is read",
  "tool.before": "Before any action",
  "tool.after": "After any action",
  "outward.before": "Before anything leaves Vyre",
  "turn.end": "When it finishes replying",
  "helper.start": "Before a helper starts",
  "helper.end": "When a helper ends",
};
const KINDS: Record<string, { choose: string; field: string; word: string }> = {
  check: { choose: "Check with an instruction", field: "Instruction", word: "Check" },
  command: { choose: "Run a command", field: "Command to run", word: "Command" },
  action: { choose: "Call an action", field: "Action to call", word: "Action" },
};

const passing = (cap: string): LiveMap => ({ cap, input: (i) => obj(i) });

export const mapsHookRules: Maps = {
  get: { "hook.list": passing("hooks.list"), "hook.runs": passing("hooks.runs.list"), "hook.policy": passing("hooks.policy.get"), "hook.agents": passing("agents.list") },
  act: {
    "hook.own": { cap: "hooks.policy.set" },
    "hook.pause": { cap: "hooks.pause" },
    "hook.remove": { cap: "hooks.remove" },
    "hook.set": { cap: "hooks.set" },
    "hook.keep": { cap: "hooks.allow_keep" },
    "hook.unallow": { cap: "hooks.allow_remove" },
  },
};

/** What hooks.set needs to make the same hook again. */
function again(h: Hook): Record<string, unknown> {
  const s = obj(h.spec);
  const body = h.kind === "command" ? { command: s["command"] ?? "", ...(Array.isArray(s["args"]) && s["args"].length ? { args: s["args"] } : {}) }
    : h.kind === "check" ? { instruction: s["instruction"] ?? "" }
    : { cap: s["cap"] ?? "", input: s["input"] ?? {} };
  return {
    scope: h.scope, event: h.event, kind: h.kind, ...(h.matcher ? { matcher: h.matcher } : {}), ...body, timeoutSec: h.timeoutSec, summary: h.line,
    helpers: h.helpers, paused: h.paused, ...(h.agentId ? { agentId: h.agentId } : {}), ...(h.threadId ? { threadId: h.threadId } : {}),
  };
}

interface Draft { event: string; kind: string; what: string; only: string; secs: string }

function make(c: Part): Own {
  const { ask, act, redraw, fmtAt, now, L, pw, btn, inp } = c;
  let hooks: Hook[] | null = null, runs: Run[] | null = null, bad: Run[] = [];
  let names = new Map<string, string>();
  let admin = false, own = false, busy = false, note = "";
  let confirm = "", removed: Hook | null = null, draft: Draft | null = null;

  async function read(): Promise<void> {
    const soft = (q: string, i?: unknown) => ask(q, i).catch(() => null);
    const me = await soft("settings.whoami");
    admin = holdsRole(me?.roles as string[] | undefined, "owner", "admin");
    if (!admin) { hooks = null; redraw(); return; }
    const space = await soft("hook.list", { scope: "space" });
    if (!space?.hooks) { hooks = null; redraw(); return; }
    const [policy, last, lately, agents, people] = await Promise.all([
      soft("hook.policy", {}),
      soft("hook.runs", { limit: RUNS_LIMIT }),
      soft("hook.runs", { scope: "space", since: now() - 7 * DAY_MS, outcomes: Object.keys(BAD), limit: RUNS_LIMIT }),
      soft("hook.agents", { section: "space" }),
      soft("settings.people"),
    ]);
    const list = (agents?.agents ?? []) as { agentId: string; name: string }[];
    const theirs = await Promise.all(list.map((a) => soft("hook.list", { scope: "agent", agentId: a.agentId })));
    const byId = new Map<string, Hook>();
    for (const h of [space, ...theirs].flatMap((x) => (x?.hooks ?? []) as Hook[])) if (!byId.has(h.id)) byId.set(h.id, h);
    names = new Map([...((people?.principals ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name] as const), ...list.map((a) => [a.agentId, a.name] as const)]);
    own = policy?.agentHooks ?? space.agentHooks ?? false;
    runs = last?.runs ?? null;
    bad = lately?.runs ?? [];
    hooks = [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
    redraw();
  }

  /** One change, then read again. Says what did not happen when it is refused. */
  async function change(failed: string, name: string, input: Record<string, unknown>, done?: () => void): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { await act(name, input); done?.(); } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    await read();
  }

  const nameOf = (id: string, other: string): string => names.get(id) ?? other;
  const whereWords = (h: Hook): string => h.scope === "space" ? "Space" : h.scope === "agent" ? `${nameOf(h.agentId ?? "", "One agent")} everywhere` : h.scope === "person" ? "One person's" : h.scope === "chat" ? "One chat" : "One run";
  const madeWords = (h: Hook): string => `Made by ${nameOf(h.madeBy, h.madeByKind === "agent" ? "an agent" : "someone")}${h.madeByKind === "admin" ? " (admin)" : ""}`;
  const whatWords = (h: Hook): string => {
    const s = obj(h.spec);
    return String((h.kind === "check" ? s["instruction"] : h.kind === "command" ? s["command"] : s["cap"]) ?? "");
  };
  function howWords(h: Hook): string {
    if (h.paused) return "Paused";
    const r = (runs ?? []).filter((x) => x.hookId === h.id).sort((a, b) => b.at - a.at)[0];
    if (r) return `Last ran ${fmtAt(r.at)}, ${LAST[r.outcome] ?? (h.kind === "check" ? "allowed" : "ran")}`;
    // "Never ran" only when the read answered and was not cut off, so it covered every run
    return runs && runs.length < RUNS_LIMIT ? "Never ran" : "Not run lately";
  }

  function needs(): string {
    const seen = new Set<string>();
    const lines = [...bad].sort((a, b) => b.at - a.at).flatMap((r) => {
      const h = hooks!.find((x) => x.id === r.hookId);
      if (!h || !BAD[r.outcome] || seen.has(r.hookId)) return [];
      seen.add(r.hookId);
      return [L(`${E(h.line)}. ${BAD[r.outcome]}${r.detail ? `: ${E(r.detail)}` : ""}, ${E(fmtAt(r.at))}.`)];
    });
    return lines.length ? L("Stopped or failed in the last week:", "g") + lines.join("") : "";
  }

  function row(h: Hook): string {
    const id = `data-id="${E(h.id)}"`;
    const act_ = h.canChange ? ` ${pw(h.paused ? "Resume" : "Pause", "hook-pause", id, "q")} ${pw("Remove", "hook-ask", id, "q")}` : "";
    let out = L(`${E(h.line)}.${act_}`);
    out += L(`${E(KINDS[h.kind]?.word ?? h.kind)}: ${E(whatWords(h))}. ${E(whereWords(h))}, ${E(madeWords(h))}. ${E(howWords(h))}.`, "g");
    for (const r of h.allowed ?? []) {
      const rid = `data-id="${E(r.id)}"`;
      const keep = h.canChange && r.review === "check" ? ` ${pw("Keep", "hook-keep", rid, "q")}` : "";
      const stop = h.canChange ? ` ${pw(r.review === "off" ? "Clear" : "Stop allowing", "hook-unallow", rid, "q")}` : "";
      out += L(`${E(allowedWords(r))}${keep}${stop}`, "g");
    }
    if (confirm === h.id) out += L(`Remove this hook? It stops running at once. ${btn("Remove", "hook-remove", id, "pri")} ${pw("Keep it", "hook-cancel", "", "q")}`);
    return out;
  }

  function choose(set: string, options: [string, string][], at: string): string {
    return options.map(([k, t]) => pw(t, `hook-${set}`, `data-id="${E(k)}" aria-pressed="${k === at}"`, k === at ? "" : "q")).join(", ");
  }

  function form(d: Draft): string {
    let out = L(`When: ${choose("when", Object.entries(WHEN), d.event)}.`);
    out += L(`Do this: ${choose("kind", Object.entries(KINDS).map(([k, v]) => [k, v.choose]), d.kind)}.`);
    out += L(`${KINDS[d.kind]!.field}: ${inp("hook-what", "", d.what)}`);
    if (ACTION_EVENTS.has(d.event)) out += L(`Only for: ${choose("only", ACTION_CHOICES.map((x) => [x.key, x.title]), d.only)}.`);
    out += L(`Stop after ${inp("hook-secs", "10", d.secs, "number")} seconds.`);
    return out + L(`${btn("Add hook", "hook-save", "", "pri")} ${pw("Cancel", "hook-cancel", "", "q")}`);
  }

  function save(d: Draft): void {
    const text = d.what.trim(), secs = Number(d.secs);
    if (!text) { note = "Say what it does first."; redraw(); return; }
    if (!Number.isInteger(secs) || secs < 1 || secs > 60) { note = "Give it from 1 to 60 seconds."; redraw(); return; }
    const matcher = ACTION_EVENTS.has(d.event) ? matcherFor(d.only) : "";
    const body = d.kind === "command" ? { command: text } : d.kind === "check" ? { instruction: text } : { cap: text, input: {} };
    void change("The hook was not added.", "hook.set", { scope: "space", event: d.event, kind: d.kind, ...(matcher ? { matcher } : {}), ...body, timeoutSec: secs }, () => { draft = null; });
  }

  return {
    load: read,
    html() {
      if (!hooks) return "";
      let out = `<p class="vs-sub">Hooks</p>`;
      out += L("A hook runs a command, asks a quick check, or does an action before or after something an agent does.", "g");
      out += L(`${own ? "Agents can add their own hooks. Space hooks stay yours." : "Agents ask you before adding a hook."} ${pw(own ? "Make them ask" : "Let them add their own", "hook-own", "", "q")}`);
      out += needs();
      out += hooks.length ? hooks.map(row).join("") : L("No hooks yet.", "g");
      if (removed) out += L(`Removed. ${E(removed.line)}. ${pw("Undo", "hook-undo", "", "q")}`);
      out += draft ? form(draft) : L(pw("Add a hook", "hook-add", "", "q"));
      return out + (note ? L(E(note)) : "");
    },
    press(name, id) {
      if (!hooks) return;
      const h = hooks.find((x) => x.id === id);
      if (name === "own") void change("That was not changed.", "hook.own", { agentHooks: !own });
      else if (name === "pause" && h) void change("That was not changed.", "hook.pause", { id, paused: !h.paused });
      else if (name === "ask" && h) { confirm = id; removed = null; note = ""; redraw(); }
      else if (name === "cancel") { confirm = ""; draft = null; note = ""; redraw(); }
      else if (name === "remove" && h) void change("It was not removed.", "hook.remove", { id }, () => { confirm = ""; removed = h; });
      else if (name === "undo" && removed) void change("It was not put back.", "hook.set", again(removed), () => { removed = null; });
      else if (name === "keep") void change("That was not changed.", "hook.keep", { id });
      else if (name === "unallow") void change("That was not changed.", "hook.unallow", { id });
      else if (name === "add") { draft = { event: "tool.before", kind: "check", what: "", only: "any", secs: "10" }; note = ""; redraw(); }
      else if (draft && name === "when") { draft.event = id; redraw(); }
      else if (draft && name === "kind") { draft.kind = id; redraw(); }
      else if (draft && name === "only") { draft.only = id; redraw(); }
      else if (draft && name === "save") save(draft);
    },
    input(key, value) {
      if (draft && (key === "what" || key === "secs")) draft[key] = value;
    },
  };
}

export const partHookRules: OwnDef = { page: "permissions", prefix: "hook", make };
