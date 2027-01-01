// Work, live: each query and action of queries.ts mapped to the capabilities the product has today (modules/computers, modules/terminal), through the app's one capability client.
// How it plugs in: the registry hands `client` below to the host, which wraps the app's capability client in it before it makes the provider. The maps name virtual capabilities ("work:state"); `workClient` answers those by composing the
// real ones and passes every other name straight through. What has no capability behind it answers `{ ok: false }` or an empty list and is written in GAPS.md.
// A browser belongs to one agent (one browser per project does not exist yet: GAPS.md 1). So a project or a goal shows the browsers and terminals of the agents on it, and an agent's id shows its own.
import type { Line, ListRow, Pointer, TabInfo, TermInfo, TermView, Tone, WorkState } from "./queries.ts";

import { SHOWN_LINES, plainLines } from "./term-feed.ts";
import { ownedBy } from "./kept.ts";
import type { LiveClient, LiveMap, LiveMaps } from "../provider/types.ts";
export type { LiveClient, LiveMap, LiveMaps } from "../provider/types.ts";

/** What the surface needs to know about the person. `me` is their user id (the id `takeoverBy` and `heldBy` carry). */
export interface WorkEnv {
  me?: string;
}

interface Profile {
  agentId: string;
  running: boolean;
  tabs: number;
  busy: boolean;
  viewers: number;
  lastActiveAt?: number;
  state: "running" | "asleep" | "waiting" | "error";
  line?: string;
  takeoverBy?: string;
  pausedBy?: string;
  held?: { count: number; first?: { what: string } };
  access: "owner" | "admin" | "viewer";
}
interface Term {
  terminalId: string;
  name: string;
  host: string;
  agentId?: string;
  state: "running" | "idle" | "exited";
  exitCode: number | null;
  heldBy?: string;
  /** Not this person's to look into or type in. */
  elsewhere?: boolean;
}

interface Closing {
  kind: string;
  id: string;
  stays?: string;
  closesAt?: number;
}

/** The one tab an agent's browser shows: the live view tells its real tabs (tabs.ts), and they take this one's place in the strip. In a project or a goal the tab also names its agent. */
export const BROWSER_TAB = "browser";
const tabOf = (project: string, agentId: string): string => (project === agentId ? BROWSER_TAB : `${BROWSER_TAB}:${agentId}`);
/** The agent a browser tab names; undefined for the plain tab. */
const agentIn = (tab: string | undefined): string | undefined => (tab?.startsWith(`${BROWSER_TAB}:`) ? tab.slice(BROWSER_TAB.length + 1) : undefined);

/** The names the surface asks for, each on a virtual capability. */
export const maps: LiveMaps = {
  get: {
    "work.state": { cap: "work:state" },
    "work.term": { cap: "work:term" },
    "work.list": { cap: "work:list" },
  },
  stream: {
    "work.frames": { cap: "work:view", path: (a) => String((a as { ws?: string }).ws ?? ""), ping: { everyMs: 5000, message: { t: "ping", seq: 0 } } },
    "work.term.live": {
      cap: "terminal.stream",
      input: (i) => ({ terminalId: (i as { term: string }).term }),
      path: (a) => (a as { ws: string }).ws,
      hello: (a) => ({ t: "hello", ticket: (a as { ticket: string }).ticket }),
      ping: { everyMs: 5000, message: { t: "ping", seq: 0 } },
    },
  },
  act: {
    "work.control": { cap: "work:control" },
    "work.wake": { cap: "work:wake" },
    "work.close": { cap: "work:close" },
    "work.new": { cap: "work:new" },
    "work.term.input": { cap: "work:term.input" },
    "work.signin": { cap: "work:signin" },
  },
};

const hhmm = (at: number | undefined): string | undefined => {
  if (at == null) return undefined;
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const key = (name: string): string => (name.split(/\s+/)[0] ?? name).toLowerCase();

/** The capsule line of a browser: the Space's own words (`profile.line`), with a tone from what it is doing. */
function toneOf(p: Profile): Tone {
  if (p.state === "waiting" || (p.held && p.held.count > 0)) return "needs";
  if (p.busy) return "working";
  return "resting";
}

export function workClient(client: LiveClient, env: WorkEnv = {}): LiveClient {
  const call = (cap: string, input: unknown): Promise<unknown> => client.call(cap, input);
  ownedBy(client.changes ?? client);
  const names = new Map<string, string>();
  const nameOf = async (agentId: string): Promise<string> => {
    const have = names.get(agentId);
    if (have) return have;
    try {
      const r = (await call("agents.get", { agentId })) as { agent: { name: string } };
      names.set(agentId, r.agent.name);
      return r.agent.name;
    } catch {
      return agentId;
    }
  };
  /** The agents whose browsers and terminals a place shows, its lead first. */
  const teamOf = async (id: string): Promise<string[]> => {
    if (id.startsWith("agt_")) return [id];
    if (id.startsWith("gol_")) {
      const { goal } = (await call("goals.get", { goalId: id })) as { goal: { leadAgentId: string; helpers: { kind: string; id: string }[] } };
      return [...new Set([goal.leadAgentId, ...goal.helpers.filter((h) => h.kind === "agent").map((h) => h.id)])];
    }
    if (id.startsWith("prj_")) {
      const { members } = (await call("projects.members.list", { projectId: id })) as { members: { kind: string; principal: string; role: string }[] };
      const agents = members.filter((m) => m.kind === "agent");
      return [...new Set([...agents.filter((m) => m.role === "lead"), ...agents].map((m) => m.principal))];
    }
    return [];
  };
  /** The agent a press is for: the one its tab names, else the first of the place. */
  const agentFor = async (i: { project: string; tab?: string }): Promise<string> => {
    const agentId = agentIn(i.tab) ?? (await teamOf(i.project))[0];
    if (!agentId) throw new Error("no agent works here");
    return agentId;
  };
  const terminals = async (team: string[]): Promise<Term[]> => {
    try {
      const r = (await call("terminal.list", { host: "agent_computer" })) as { terminals: Term[] };
      return r.terminals.filter((t) => t.agentId !== undefined && team.includes(t.agentId));
    } catch {
      return [];
    }
  };
  const myId = (): string | undefined => env.me ?? (client.session?.read("me") as { id?: string } | undefined)?.id;
  const mine = (who: string | undefined): boolean => {
    const me = myId();
    return !!who && (me === undefined || who === me);
  };

  const browserTab = async (project: string, p: Profile): Promise<TabInfo> => {
    const name = await nameOf(p.agentId);
    const agent = key(name);
    const whose = project === p.agentId ? "Browser" : `${name}'s browser`;
    const asleep = p.state === "asleep";
    const line: Line | null = p.line ? { agent, text: p.line, tone: toneOf(p) } : null;
    const tab: TabInfo = { id: tabOf(project, p.agentId), title: p.tabs > 1 ? `${whose}, ${p.tabs} tabs` : whose, url: "", icon: "blank", agent, working: p.busy && !asleep, line, page: { kind: "live" }, held: mine(p.takeoverBy) };
    if (asleep) tab.asleep = hhmm(p.lastActiveAt) ?? "";
    if (p.busy && !p.takeoverBy) {
      const pt = (await call("computers.browser.pointer", { agentId: p.agentId }).catch(() => null)) as { state?: string; pointer?: { x: number; y: number; label?: string } } | null;
      if (pt && pt.state === "live" && pt.pointer) {
        const ptr: Pointer = { agent, x: pt.pointer.x, y: pt.pointer.y };
        if (pt.pointer.label) ptr.label = pt.pointer.label;
        tab.pointer = ptr;
      }
    }
    return tab;
  };

  /** Why each terminal stays, or when it closes, from the list the closing rule itself writes (terminal.workspace_list). */
  const closing = async (team: string[]): Promise<Map<string, Closing>> => {
    const said = new Map<string, Closing>();
    for (const agentId of team) {
      const r = (await call("terminal.workspace_list", { agentId }).catch(() => null)) as { rows?: Closing[] } | null;
      for (const row of r?.rows ?? []) if (row.kind === "terminal") said.set(row.id, row);
    }
    return said;
  };

  /** What is open in a place; null when a project or a goal has no browser and no terminal. */
  const state = async (project: string): Promise<WorkState | null> => {
    const team = await teamOf(project);
    if (!team.length) return null;
    const [prof, terms] = await Promise.all([call("computers.browser.profiles", {}) as Promise<{ profiles: Profile[] }>, terminals(team)]);
    const profiles = team.flatMap((id) => prof.profiles.filter((p) => p.agentId === id));
    if (!profiles.length && !terms.length && project !== team[0]) return null;
    const tabs = await Promise.all(profiles.map((p) => browserTab(project, p)));
    const until = terms.length ? await closing(team) : new Map<string, Closing>();
    const tl: TermInfo[] = await Promise.all(
      terms.map(async (t) => {
        const o: TermInfo = { id: t.terminalId, name: t.name, agent: key(await nameOf(t.agentId!)), running: t.state === "running", line: null, held: mine(t.heldBy), ...(t.elsewhere ? { theirs: true as const } : {}) };
        const row = until.get(t.terminalId);
        if (row?.stays !== undefined) o.stays = row.stays;
        if (row?.closesAt !== undefined) o.closesAt = row.closesAt;
        if (t.state === "exited") o.finished = t.exitCode == null ? "Finished." : `Finished, exit ${t.exitCode}.`;
        return o;
      }),
    );
    const control = [...tabs, ...tl].some((x) => x.held);
    return { project, asleep: tabs.length === 0 && tl.length === 0, tabs, terms: tl, control };
  };
  /** A watch never hears of a failed read, so a failure is an answer of its own. One the Space refuses is the same as nothing there. */
  const answered = (project: string): Promise<WorkState | null | { failed: true }> => state(project).catch((e: unknown) => (client.refused?.(e) ? null : { failed: true as const }));

  const term = async (terminalId: string): Promise<TermView> => {
    // asked together: on a far line one after the other is the wait twice
    const [r, t] = (await Promise.all([call("terminal.read", { terminalId, lines: SHOWN_LINES }), call("terminal.get", { terminalId }).catch(() => null)])) as [{ text: string }, { terminal: Term } | null];
    return { lines: plainLines(r.text), running: t ? t.terminal.state === "running" : false };
  };

  const list = async (): Promise<{ line: string; rows: ListRow[] }> => {
    const r = (await call("computers.browser.profiles", {})) as { profiles: Profile[] };
    const rows: ListRow[] = await Promise.all(
      r.profiles.map(async (p) => {
        const name = await nameOf(p.agentId);
        const asleep = p.state === "asleep";
        return { id: p.agentId, name, summary: asleep ? "Asleep. Wakes when someone needs it." : `Chrome with ${p.tabs} ${p.tabs === 1 ? "tab" : "tabs"}`, asleep, agent: key(name), when: asleep ? `Asleep since ${hhmm(p.lastActiveAt) ?? ""}`.trim() : p.busy ? "Now" : "Idle" };
      }),
    );
    const awake = rows.filter((x) => !x.asleep).length;
    return { line: `${awake} awake, ${rows.length - awake} asleep.`, rows };
  };

  const isTerm = (id: string | undefined): boolean => !!id && id !== BROWSER_TAB && agentIn(id) === undefined;

  const mapped: Record<string, (i: never) => Promise<unknown>> = {
    "work:state": (i: { project: string }) => answered(i.project),
    "work:term": (i: { term: string }) => term(i.term),
    "work:list": () => list(),
    "work:view": async (i: { project: string; tab?: string }) => {
      const a = (await call("computers.browser.stream", { agentId: await agentFor(i) })) as { url: string; ws?: string; width?: number; height?: number; expiresAt?: number };
      return a;
    },
    "work:control": async (i: { project: string; on: boolean; tab?: string; only?: true }) => {
      const verb = i.on ? "take_over" : "give_back";
      if (isTerm(i.tab)) {
        try {
          await call(`terminal.${verb}`, { terminalId: i.tab });
        } catch (e) {
          const t = i.on ? ((await call("terminal.get", { terminalId: i.tab }).catch(() => null)) as { terminal: Term } | null) : null;
          if (t?.terminal.heldBy && !mine(t.terminal.heldBy)) return { elsewhere: true };
          throw e;
        }
      } else {
        const r = (await call(`computers.browser.${verb}`, { agentId: await agentFor(i) })) as { ticket?: string };
        if (i.on) return { pass: r.ticket };
      }
      if (!i.on && !i.only) {
        // handing back hands back everything this person holds in the project
        for (const t of await terminals(await teamOf(i.project))) if (mine(t.heldBy) && t.terminalId !== i.tab) await call("terminal.give_back", { terminalId: t.terminalId }).catch(() => null);
      }
      return {};
    },
    "work:wake": async (i: { project: string; tab?: string }) => {
      await call("computers.browser.warm", { agentId: await agentFor(i) });
      return { ok: true };
    },
    "work:close": async (i: { tab: string }) => {
      if (!isTerm(i.tab)) return { ok: false };
      await call("terminal.close", { terminalId: i.tab });
      return { ok: true };
    },
    "work:new": async (i: { project: string; kind: "tab" | "term" }) => {
      const agentId = await agentFor(i);
      if (i.kind !== "term") {
        // a browser that is open is shown; with none, the first agent's is started
        const open = (await state(i.project))?.tabs[0];
        if (!open) await call("computers.browser.warm", { agentId });
        return { id: open?.id ?? tabOf(i.project, agentId) };
      }
      const r = (await call("terminal.open", { host: "agent_computer", agentId, idempotencyKey: crypto.randomUUID() })) as { terminal: { terminalId: string } };
      await call("terminal.take_over", { terminalId: r.terminal.terminalId }).catch(() => null);
      return { id: r.terminal.terminalId };
    },
    "work:term.input": async (i: { term: string; line: string; end?: string }) => {
      await call("terminal.input", { terminalId: i.term, data: i.line + (i.end ?? "\r") });
      return { ok: true };
    },
    "work:signin": async (i: { project: string; tab?: string; how: "here" | "mychrome" }) => {
      if (i.how === "here") await call("computers.browser.take_over", { agentId: await agentFor(i) });
      return {};
    },
  };

  return {
    ...client,
    call: (cap, input) => (mapped[cap] ? (mapped[cap] as (i: unknown) => Promise<unknown>)(input) : call(cap, input)),
  };
}

/** The registry's name for it: the app's client, wrapped, is what this surface's maps are read through. */
export const client = (app: LiveClient): LiveClient => workClient(app);
