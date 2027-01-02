// Approvals, on the Permissions page: which kinds of action wait for a yes and who gives it (for everyone, the owner floor, or one agent), and what the person said to always allow.
// A change is reviewed, applied, then read back. Reading needs no role; changing needs policy.manage, and the owner floor is the owner's alone. Works in a Personal Space too.
import { holdsRole } from "./holds-role.ts";
import { esc as E } from "./esc.ts";
import { refused } from "./refused.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

type Scope = "space" | "floor" | "agent";
type Ok = "low" | "medium" | "high";
export interface Rule {
  act: string; scope: Scope; agentId?: string; mode: "hold" | "allow"; approvers: string; agentOkFor?: Ok; afterHours: number;
  onTimeout: "drop" | "escalate"; escalateTo: "delegate" | "role"; peopleOnly?: boolean;
}
interface Act { key: string; title: string; risk: Ok; peopleOnly: boolean }
interface Allowed { id: string; act: string; target: string; kind: string; agentId?: string; projectId?: string; threadId?: string; expiresAt?: number }
interface Draft { act: string; mode: "hold" | "allow"; approvers: string; agentOkFor: Ok | ""; afterHours: string; onTimeout: "drop" | "escalate"; escalateTo: "delegate" | "role" }

// What the server will not let a rule change (modules/gate/projections.ts ACTS): these always wait for a person, and the last two only for the person asked.
const ALWAYS = new Set(["connection_change", "deploy", "signin_change", "access", "agent_erase", "github_approval"]);
const PERSON_ONLY = new Set(["agent_erase", "github_approval"]);
const SCOPES: readonly (readonly [Scope, string])[] = [["space", "Everyone"], ["floor", "Owner's minimum"], ["agent", "One agent"]];
const DOES: Record<string, string> = {
  send: "message", post: "post to", pay: "pay", delete: "delete", transfer: "transfer to", enroll_node: "add a computer for", connection_change: "change the connection to",
  push_protected: "push to", secret_export: "export a secret to", site_promote: "publish", deploy: "run code with the keys of", signature_send: "send for signature to",
  spend_raise: "raise the spend limit of", signin_change: "change the sign-in of", admit: "let in", authority: "change what is allowed for", access: "change the access of",
  approve: "approve", github_approval: "use GitHub for", agent_erase: "delete for good", install: "install from",
};

const GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ["Sending and money", ["send", "post", "signature_send", "pay", "spend_raise"]],
  ["Deleting", ["delete", "agent_erase"]],
  ["People and access", ["admit", "access", "transfer", "authority", "approve", "signin_change", "connection_change", "enroll_node"]],
  ["Sites and code", ["site_promote", "push_protected", "deploy", "github_approval", "secret_export", "install"]],
];

export const mapsApprovalRules: Maps = {
  get: {
    "gaterules.acts": { cap: "gate.acts.list", input: () => ({}) },
    "gaterules.rules": { cap: "gate.rules.list" },
    "gaterules.agents": { cap: "agents.list" },
    "gaterules.allowed": { cap: "gate.allow.list", input: () => ({}) },
    "gaterules.projects": { cap: "projects.list", input: () => ({ limit: 500 }) },
  },
  act: {
    "gaterules.set": { cap: "gate.rules.set" },
    "gaterules.allow-remove": { cap: "gate.allow.remove" },
  },
};

const who = (approvers: string): string =>
  approvers === "asker" ? "the person asking" : approvers === "owner" ? "the Space owner" : approvers === "role:admin" ? "an admin" : `someone with the ${approvers.replace(/^role:/, "")} role`;
const hours = (n: number): string => `${n} ${n === 1 ? "hour" : "hours"}`;

// Where an Always allow applies, narrowest name first: the list is read by place, so a person sees what runs in a project or for one agent.
const PLACES = ["all", "project", "agent", "chat"] as const;
const placeOf = (r: Allowed): (typeof PLACES)[number] => (r.projectId ? "project" : r.threadId ? "chat" : r.agentId ? "agent" : "all");

/** What the rule reaches, in words: the star and a named part of authority are never shown as written. */
export function reaches(r: { act: string; target: string }, names: ReadonlyMap<string, string>): string {
  if (r.target === "*") return r.act === "send" || r.act === "admit" ? "anyone" : "anything";
  if (r.target.startsWith("scope:")) return `${r.target.slice(6)} settings`;
  return names.get(r.target) ?? (/^[a-z]{2,6}_[A-Za-z0-9]+$/.test(r.target) ? "a thing in this Space" : r.target);
}

/** The input of a change: only what the server takes for this kind of action. */
export function ruleInput(d: Draft, scope: Scope, agentId: string): Record<string, unknown> | string {
  const afterHours = Number(d.afterHours.trim());
  if (!Number.isInteger(afterHours) || afterHours < 1) return "Give the time to wait as a whole number of hours.";
  const out: Record<string, unknown> = { act: d.act, scope, ...(scope === "agent" ? { agentId } : {}), mode: d.mode, afterHours };
  if (!PERSON_ONLY.has(d.act)) {
    // "the person asking" is what these start from and cannot be chosen for them, so it is left to the server
    if (!(ALWAYS.has(d.act) && d.approvers === "asker")) out.approvers = d.approvers;
    out.onTimeout = d.onTimeout;
    out.escalateTo = d.escalateTo;
  }
  if (!ALWAYS.has(d.act) && d.agentOkFor) out.agentOkFor = d.agentOkFor;
  return out;
}

function make(c: Part): Own {
  const { ask, act, redraw, L, pw, btn, inp, fmtAt } = c;
  let read = false, may = false, owner = false, busy = false, note = "", allowNote = "";
  let acts: Act[] | null = null, rules: Rule[] | null = null, spaceRules: Rule[] = [], floorRules: Rule[] = [];
  let allowed: Allowed[] | null = null, agents: { agentId: string; name: string }[] | null = null, next: string | undefined;
  let names = new Map<string, string>();
  let projects = new Map<string, string>();
  let scope: Scope = "space", agentId = "", draft: Draft | null = null, preview: Record<string, unknown> | null = null;

  const listInput = () => ({ scope, ...(scope === "agent" ? { agentId } : {}) });

  async function readRules(): Promise<void> {
    if (scope === "agent" && !agentId) { rules = []; return; }
    const at = `${scope}:${agentId}`;
    const [mine, space, floor] = await Promise.all([ask("gaterules.rules", listInput()), ask("gaterules.rules", { scope: "space" }), ask("gaterules.rules", { scope: "floor" })]);
    if (at !== `${scope}:${agentId}`) return; // another list was chosen meanwhile
    rules = mine?.rules && space?.rules && floor?.rules ? mine.rules : null;
    spaceRules = space?.rules ?? []; floorRules = floor?.rules ?? [];
  }

  async function readAllowed(): Promise<void> {
    allowed = (await ask("gaterules.allowed"))?.rules?.filter((r: Allowed) => r.kind === "always") ?? null;
    if (!allowed?.some((r) => r.projectId)) return;
    // a name is a nicety: without it the rule still shows, and can still be taken back
    const out = await ask("gaterules.projects").catch(() => null);
    projects = new Map((out?.projects ?? []).map((p: { projectId: string; title: string }) => [p.projectId, p.title]));
  }

  async function readAgents(): Promise<void> {
    const out = await ask("gaterules.agents", { section: "space", limit: 100, ...(next ? { cursor: next } : {}) });
    if (!out?.agents) { note = "The agents could not be loaded."; return; }
    const have = new Set((agents ?? []).map((a) => a.agentId));
    agents = [...(agents ?? []), ...out.agents.filter((a: { agentId: string }) => !have.has(a.agentId))];
    next = out.next;
    for (const a of out.agents) names.set(a.agentId, a.name);
  }

  async function load(): Promise<void> {
    const [me, list, people] = await Promise.all([ask("settings.whoami"), ask("gaterules.acts"), ask("settings.people")]);
    may = (me?.permissions ?? []).includes("policy.manage");
    owner = holdsRole(me?.roles, "owner");
    acts = list?.acts ?? null;
    names = new Map((people?.principals ?? []).map((p: { id: string; name: string }) => [p.id, p.name]));
    agents = null; next = undefined; draft = null; preview = null;
    if (acts) await Promise.all([readRules(), readAllowed(), readAgents()]);
    read = true;
    redraw();
  }

  const titleOf = (key: string): string => acts?.find((a) => a.key === key)?.title ?? "This action";
  const mayEdit = (): boolean => may && (scope !== "floor" || owner) && (scope !== "agent" || agentId !== "");
  const stored = (list: Rule[], key: string) => list.find((r) => r.act === key);

  const lateOf = (r: Rule): string => (PERSON_ONLY.has(r.act) || r.onTimeout === "drop" ? "dropped" : "passed on");
  const waitOf = (r: Rule): string => `after ${hours(r.afterHours)} unanswered it is ${lateOf(r)}`;

  /** The wait most lines share, said once at the top; a line says its own only where it differs. */
  function usual(list: readonly Rule[]): string {
    const n = new Map<string, number>();
    for (const r of list) if (r.mode === "hold") n.set(waitOf(r), (n.get(waitOf(r)) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  }

  function says(r: Rule, common: string): string {
    if (r.mode === "allow") return "runs without approval";
    return `${PERSON_ONLY.has(r.act) ? "the person it is asked of" : who(r.approvers)}${waitOf(r) === common ? "" : `; ${waitOf(r)}`}`;
  }

  function open(key: string): void {
    const mine = stored(rules ?? [], key);
    const source = mine ?? (scope === "agent" ? stored(floorRules, key) : undefined) ?? (scope !== "space" ? stored(spaceRules, key) : undefined);
    if (!source) return;
    draft = {
      act: key, mode: scope === "floor" || ALWAYS.has(key) ? "hold" : source.mode, approvers: source.approvers, agentOkFor: source.agentOkFor ?? "",
      afterHours: String(source.afterHours), onTimeout: source.onTimeout, escalateTo: source.escalateTo,
    };
    preview = null; note = "";
  }

  const pick = (label: string, id: string, on: boolean): string => pw(label, "gate-pick", `data-id="${E(id)}" aria-pressed="${on}"`, on ? "on" : "q");
  const row = <T extends string>(label: string, field: string, now: T, choices: readonly (readonly [T, string])[]): string =>
    L(`${label}: ${choices.map(([v, name]) => pick(name, `${field}:${v}`, now === v)).join(", ")}`);

  function form(d: Draft): string {
    let h = stored(rules ?? [], d.act) ? "" : L("This starts from the stricter parent rule.", "g");
    if (scope !== "floor" && !ALWAYS.has(d.act)) h += row("Decision", "mode", d.mode, [["hold", "Require approval"], ["allow", "Allow without approval"]]);
    else if (ALWAYS.has(d.act)) h += L("This always waits for a person.", "g");
    if (!PERSON_ONLY.has(d.act)) {
      const choices: [string, string][] = [...(ALWAYS.has(d.act) && d.approvers !== "asker" ? [] : [["asker", "The person asking"] as [string, string]]), ["owner", "Space owner"], ["role:admin", "An admin"]];
      if (!choices.some(([v]) => v === d.approvers) && d.approvers !== "asker") choices.push([d.approvers, E(who(d.approvers))]);
      h += row("Who says yes", "approvers", d.approvers, choices);
    }
    if (agentsOffered(d.act)) h += row("Agents may say yes up to", "agentOkFor", d.agentOkFor, [["", "People only"], ["low", "Low risk"], ["medium", "Medium risk"], ["high", "High risk"]]);
    h += L(`Hours to wait: ${inp("gate-hours", "24", d.afterHours)}`);
    if (!PERSON_ONLY.has(d.act)) {
      h += row("If nobody answers", "onTimeout", d.onTimeout, [["drop", "Drop the action"], ["escalate", "Escalate"]]);
      if (d.onTimeout === "escalate") h += row("Escalate to", "escalateTo", d.escalateTo, [["delegate", "Delegate"], ["role", "Approver role"]]);
    }
    if (!preview) h += L(`${btn("Review change", "gate-review", "", "pri")} ${pw("Cancel", "gate-cancel", "", "q")}`);
    else h += confirm(preview) + L(`${btn("Apply rule", "gate-apply", "", "pri")} ${pw("Back", "gate-back", "", "q")}`);
    return `<div class="vs-d">${h}</div>`;
  }

  /** True where the page offers who but a person may say yes. */
  const agentsOffered = (key: string): boolean => !ALWAYS.has(key) && acts?.find((a) => a.key === key)?.peopleOnly === false;

  function confirm(p: Record<string, unknown>): string {
    const key = String(p.act), title = E(titleOf(key));
    const whose = scope === "agent" ? ` for ${E(names.get(agentId) ?? "this agent")}` : scope === "floor" ? " under the owner's minimum" : "";
    if (p.mode !== "hold") return L(`${title}${whose} will run without approval here. Stricter parent rules still win.`);
    const by = PERSON_ONLY.has(key) ? "the person it is asked of" : E(who(String(p.approvers ?? "asker")));
    const late = p.onTimeout === "escalate" ? `is passed to ${p.escalateTo === "role" ? "the approver role" : "a delegate"}` : "is dropped";
    const okFor = p.agentOkFor ? ` Agents may say yes up to ${E(p.agentOkFor)} risk.` : agentsOffered(key) ? " Only people may say yes." : "";
    return L(`${title}${whose} will wait for a yes from ${by}. Unanswered after ${hours(Number(p.afterHours))}, it ${late}.${okFor}`);
  }

  function apply(): void {
    const sent = preview;
    if (!sent || !draft || busy || !mayEdit()) return;
    // a field typed in after the review is not redrawn while typing, so what is applied is checked against what is in the form now
    if (JSON.stringify(ruleInput(draft, scope, agentId)) !== JSON.stringify(sent)) { preview = null; note = "The form changed after the review. Review it again."; return; }
    const peopleOnly = sent.mode === "hold" && !sent.agentOkFor && agentsOffered(String(sent.act));
    busy = true; note = ""; redraw();
    void (async () => {
      try {
        await act("gaterules.set", sent);
        const back = await ask("gaterules.rules", { scope: sent.scope, ...(sent.agentId ? { agentId: sent.agentId } : {}) });
        const got: Rule | undefined = back?.rules?.find((r: Rule) => r.act === sent.act);
        const match = got !== undefined && (!peopleOnly || got.peopleOnly === true) && Object.entries(sent).every(([k, v]) => (got as unknown as Record<string, unknown>)[k] === v);
        draft = null; preview = null;
        note = !back?.rules ? "The change was sent, but the rules could not be read back. Check the rule before relying on it."
          : match ? "Approval rule saved." : "The saved approval rule did not match the reviewed rule. Check it above.";
      } catch (e) { note = refused("The rule was not saved.", e); }
      await readRules();
      busy = false; redraw();
    })();
  }

  function ruleList(): string {
    let h = L(`Rules for: ${SCOPES.map(([id, name]) => pw(name, "gate-scope", `data-id="${id}" aria-pressed="${scope === id}"`, scope === id ? "on" : "q")).join(", ")}`);
    if (scope === "floor") h += L(owner ? "The owner's minimum is the least that is asked for, whatever other rules say." : "Only the Space owner can change the owner's minimum.", "g");
    if (scope === "agent") {
      if (!agents) h += L("The agents could not be loaded.", "g");
      else if (!agents.length) h += L("There are no shared agents yet.", "g");
      else h += L(agents.map((a) => pw(E(a.name), "gate-agent", `data-id="${E(a.agentId)}" aria-pressed="${agentId === a.agentId}"`, agentId === a.agentId ? "on" : "q")).join(", "));
      if (next) h += L(pw("Show more", "gate-more", "", "q"));
      if (!agentId) return h + L("Choose an agent to review its approval overrides.", "g");
    }
    if (!rules) return h + L("The rules could not be loaded.", "g") + L(pw("Try again", "gate-reload"));
    const common = usual(rules);
    if (common) h += L(`Each one waits for a yes from the person named; ${common}.`, "g");
    const grouped = new Set(GROUPS.flatMap(([, keys]) => keys));
    for (const [head, keys] of [...GROUPS, ["Other", acts!.map((a) => a.key).filter((k) => !grouped.has(k))] as const]) {
      const inIt = keys.flatMap((k) => acts!.filter((a) => a.key === k));
      if (!inIt.length) continue;
      h += L(`<b>${head}</b>`);
      for (const a of inIt) {
        const r = stored(rules, a.key);
        const text = r ? says(r, common) : scope === "agent" ? "no rule of its own; the stricter parent rule applies" : "uses the stricter parent rule";
        const change = mayEdit() && draft?.act !== a.key ? ` ${pw("Change", "gate-open", `data-id="${E(a.key)}"`, "q")}` : "";
        h += L(`${E(a.title)}: ${E(text)}.${change}`);
        if (draft?.act === a.key) h += form(draft);
      }
    }
    return h;
  }

  const whoIs = (r: Allowed): string => (r.agentId ? (names.get(r.agentId) ?? "An agent") : "Any agent");
  const heading = (r: Allowed): string => {
    const place = placeOf(r);
    return place === "project" ? `In ${projects.get(r.projectId as string) ?? "a project"}` : place === "chat" ? "In one chat" : place === "agent" ? `For ${whoIs(r)}` : "Everywhere";
  };

  function allowedList(): string {
    let h = `<p class="vs-sub">Always allowed</p>`;
    if (!allowed) return h + L("What is always allowed could not be loaded.", "g") + L(pw("Try again", "gate-reload"));
    if (!allowed.length) h += L("Nothing is always allowed. When an agent asks, choose Always allow, and the rule shows here.", "g");
    let at = "";
    for (const r of [...allowed].sort((a, b) => PLACES.indexOf(placeOf(a)) - PLACES.indexOf(placeOf(b)) || heading(a).localeCompare(heading(b)))) {
      if (heading(r) !== at) { at = heading(r); h += L(`<b>${E(at)}</b>`); }
      const until = r.expiresAt ? ` until ${E(fmtAt(r.expiresAt))}` : "";
      h += L(`${E(whoIs(r))} can ${DOES[r.act] ?? "act on"} ${E(reaches(r, names))} without asking${until}. ${pw("Ask me again", "gate-remove", `data-id="${E(r.id)}"`, "q")}`);
    }
    if (allowNote) h += L(E(allowNote));
    return h;
  }

  async function remove(id: string): Promise<void> {
    const r = allowed?.find((x) => x.id === id);
    if (!r || busy) return;
    busy = true; allowNote = ""; redraw();
    try {
      await act("gaterules.allow-remove", { id });
      await readAllowed();
      const still = (allowed as Allowed[] | null)?.some((x) => x.id === id);
      allowNote = still ? "It is still listed. Try again." : `Done. ${r.agentId ? (names.get(r.agentId) ?? "The agent") : "Agents"} ${r.agentId ? "asks" : "ask"} again.`;
    } catch (e) { allowNote = refused("Not changed.", e); }
    busy = false; redraw();
  }

  function choose(id: string): void {
    const at = id.indexOf(":"), field = id.slice(0, at), v = id.slice(at + 1);
    if (!draft) return;
    draft = { ...draft, [field]: v } as Draft;
    preview = null; note = "";
  }

  function review(): void {
    if (!draft || !mayEdit()) return;
    const made = ruleInput(draft, scope, agentId);
    if (typeof made === "string") note = made;
    else { preview = made; note = ""; }
  }

  async function switchTo(to: Scope, agent: string): Promise<void> {
    scope = to; agentId = agent; draft = null; preview = null; note = ""; rules = [];
    redraw();
    await readRules();
    redraw();
  }

  return {
    load,
    html() {
      if (!read || !acts) return "";
      return `<p class="vs-sub">What waits for a yes</p>${ruleList()}${busy ? L("Working.", "g") : ""}${note ? L(E(note)) : ""}${allowedList()}`;
    },
    press(name, id) {
      if (busy) return;
      if (name === "scope") { const s = SCOPES.find(([k]) => k === id)?.[0]; if (s) void switchTo(s, s === "agent" ? agentId : ""); }
      else if (name === "agent") void switchTo("agent", id);
      else if (name === "more") void readAgents().then(redraw);
      else if (name === "open") { if (mayEdit()) open(id); }
      else if (name === "pick") choose(id);
      else if (name === "cancel") { draft = null; preview = null; note = ""; }
      else if (name === "back") preview = null;
      else if (name === "review") review();
      else if (name === "apply") apply();
      else if (name === "remove") void remove(id);
      else if (name === "reload") void load();
      redraw();
    },
    input(key, value) {
      if (key === "hours" && draft) draft.afterHours = value;
    },
  };
}

export const partApprovalRules: OwnDef = { page: "permissions", prefix: "gate", make };
