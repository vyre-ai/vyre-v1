// Skills and Connectors on the product's own capabilities, one capability for each name: skills.page, skills.history, plugins.connections.home, plugins.registry.search,
// and for changes skills.mine.set, skills.shared.decide, skills.share, skills.undo, plugins.connection.update, plugins.connection.add_mine.
// A name with no capability behind it (a tool switch, a suggestion, change by saying, send to one person, teach) has no map: the provider says "not available yet" and changes nothing. GAPS.md lists them.
// A value of a key never reaches this surface: the capabilities answer names, hosts and handles only, and these maps copy only those.
import type { LiveMap, LiveMaps } from "../provider/types.ts";
import { connectMaps } from "./connect-live.ts";
import type { AgentSwitch, AppRecord, Item, Probe, Reach, State, Version, Who } from "./queries.ts";

interface Perms { scripts: string[]; mcpServers: { name: string; target: string; keys: string[] }[]; network: string[]; vaultKeys: string[] }
interface Own { skillId: string; name: string; label?: string; description: string; source: string; origin: string; version?: string; projectId?: string; agents: string[]; enabled: boolean; perms: Perms; sharedWith: string[]; updatedAt: number }
interface Card { skillId: string; name: string; label?: string; description: string; sharerName: string; toSpace: boolean; source: string; perms: Perms; state: "waiting" | "added" | "not_now"; growth: string[]; agents: string[]; enabled: boolean; updatedAt: number }
interface Space { skillId: string; name: string; label?: string; description: string; source: string; version?: string; enabled: boolean; perms: Perms; updatedAt?: number }
interface Page { mine: Own[]; waiting: Card[]; shared?: Card[]; space: Space[]; agents: { agentId: string; name: string }[]; me: string }
interface Row { key: string; kind: string; name: string; title: string; scope: "mine" | "space" | "agent"; connectionId?: string; owner?: string; agentId?: string; share: string[]; address: string; enabled: boolean; health: string; healthNote?: string; tools?: number; usedAt?: number; usedBy: string[]; keys: string[] }
interface Home { mine: Row[]; space: Row[]; agents: Row[] }

const who = (id: string, name: string, agent = false): Who => ({ id, name, agent });
const REACH_WORDS: Record<Reach, string> = { everyone: "Everyone here", people: "People you chose", project: "This project", me: "Only you" };
const fromLink = (s: string) => /^(link|github|marketplace):/.test(s);
const host = (a: string) => { const m = a.match(/^https?:\/\/([^/\s]+)/i); return m ? m[1]! : ""; };
/** A day, such as 2023-11-14, from a time in milliseconds, worked out by hand so no clock is read */
function ymd(ts: number): string {
  const z = Math.floor(ts / 86400000) + 719468, era = Math.floor(z / 146097), doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp < 10 ? mp + 3 : mp - 9, y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
const ago = (ts?: number) => (ts ? ymd(ts) : "not yet");

function reachOf(shared: string[], projectId?: string): Reach {
  if (shared.includes("*") || shared.includes("everyone")) return "everyone";
  if (shared.length) return "people";
  return projectId ? "project" : "me";
}
function agentsOf(pick: string[], all: { agentId: string; name: string }[]): AgentSwitch[] {
  return all.map((a) => ({ id: a.agentId, name: a.name, on: pick.includes("*") || pick.includes(a.agentId) }));
}
function skillItem(base: { id: string; name: string; line: string; by: Who; reach: Reach; state: State; perms: Perms; agents: AgentSwitch[]; last: string; origin?: boolean; link?: string }): Item {
  const hosts = [...base.perms.network, ...base.perms.mcpServers.map((m) => host(m.target) || m.name)];
  return {
    id: base.id, kind: "skill", name: base.name, line: base.line, by: base.by, reach: base.reach, who: REACH_WORDS[base.reach], state: base.state,
    used: 0, worked: 0, failed: 0, last: base.last, parts: [], needs: { keys: base.perms.vaultKeys, hosts, knows: [] }, agents: base.agents, versions: [], suggestions: [],
    ...(base.perms.scripts.length ? { scripts: base.perms.scripts.length } : {}),
    ...(base.origin ? { origin: "outside" as const, ...(base.link ? { link: base.link } : {}) } : {}),
  };
}
function connItem(r: Row): Item {
  const reach: Reach = r.share.includes("everyone") ? "everyone" : r.scope === "space" ? "people" : "me";
  const note = r.health === "ok" ? "" : r.healthNote ? ` ${r.healthNote}` : ` ${r.health.replace(/_/g, " ")}.`;
  return {
    id: r.connectionId || r.key, kind: "connection", name: r.title || r.name, line: (r.address ? `${host(r.address) || r.address}.` : "") + note, by: who(r.agentId || r.owner || "you", r.agentId ? "An agent" : r.scope === "space" ? "An admin" : "You", !!r.agentId),
    reach, who: REACH_WORDS[reach], state: r.enabled ? "inuse" : "retired", used: 0, worked: 0, failed: 0, last: ago(r.usedAt), via: "MCP",
    moreTools: r.tools ?? 0, parts: [], needs: { keys: r.keys, hosts: [host(r.address) || r.address].filter(Boolean), knows: [] },
    agents: r.usedBy.map((a) => ({ id: a, name: a, on: true })), versions: [], suggestions: [],
  };
}

/** The skills: Mine, those shared with you or brought from a link, and the Space's. */
export function skillsOut(answer: unknown): Item[] {
  const p = answer as Page | null; if (!p) return [];
  const me = who(p.me, "You"), agents = p.agents ?? [];
  const out: Item[] = [];
  for (const s of p.mine ?? []) out.push(skillItem({ id: s.skillId, name: s.label || s.name, line: s.description, by: me, reach: reachOf(s.sharedWith, s.projectId), state: s.enabled ? "inuse" : "retired", perms: s.perms, agents: agentsOf(s.agents, agents), last: ago(s.updatedAt) }));
  for (const c of p.waiting ?? []) out.push(skillItem({ id: c.skillId, name: c.label || c.name, line: c.description, by: who(c.sharerName, c.sharerName), reach: "me", state: fromLink(c.source) ? "held" : "draft", perms: c.perms, agents: agentsOf(c.agents, agents), last: "not yet", origin: fromLink(c.source), ...(fromLink(c.source) ? { link: c.source.replace(/^[a-z]+:/, "") } : {}) }));
  // added ones only: a dismissed one stays away, as before
  for (const c of p.shared ?? []) if (c.state === "added") out.push(skillItem({ id: c.skillId, name: c.label || c.name, line: c.description, by: who(c.sharerName, c.sharerName), reach: "me", state: c.enabled ? "inuse" : "retired", perms: c.perms, agents: agentsOf(c.agents, agents), last: ago(c.updatedAt) }));
  for (const s of p.space ?? []) out.push(skillItem({ id: s.skillId, name: s.label || s.name, line: s.description, by: who("space", "An admin"), reach: "everyone", state: s.enabled ? "inuse" : "retired", perms: s.perms, agents: agentsOf(["*"], agents), last: ago(s.updatedAt) }));
  return out;
}
/** The connectors: Mine, the Space's and the agents' own. */
export function connectorsOut(answer: unknown): Item[] {
  const h = answer as Home | null; if (!h) return [];
  return [...(h.mine ?? []), ...(h.space ?? []), ...(h.agents ?? [])].map(connItem);
}
export function versionsOut(answer: unknown): Version[] | null {
  const r = answer as { revisions?: { rev: number; by: string; authorKind: "person" | "agent"; summary: string; at: number }[] } | null;
  return r?.revisions ? r.revisions.map((x) => ({ id: "v" + x.rev, by: who(x.by, x.by, x.authorKind === "agent"), when: ago(x.at), why: x.summary })) : null;
}
/** A plain record of one connection: who connected it, who used it, where its sign-in lives. */
export function recordOut(answer: unknown, input: unknown): AppRecord | null {
  const id = (input as { id: string }).id;
  const it = connectorsOut(answer).find((x) => x.id === id); if (!it) return null;
  return { id, name: it.name, via: "MCP", by: it.by, head: `Connected by ${it.by.name}`, gist: it.line, steps: [], tools: [], toolCount: it.moreTools ?? 0, vault: it.needs.keys[0] ? "The sign-in is in the Vault." : "", skill: null, fix: null, use: it.agents.filter((a) => a.on).map((a) => ({ id: a.id, name: a.name, agent: true })), usenote: "The agents that used it.", routines: [], learning: null };
}

const ok = () => ({ ok: true });
const i = (x: unknown) => x as Record<string, unknown>;
const refuse = (what: string): never => { throw new Error(`${what} is not possible.`); };
const act = (cap: string, input: (x: Record<string, unknown>) => unknown, out: LiveMap["out"] = ok): LiveMap => ({ cap, input: (x) => input(i(x)), out });

export const maps: LiveMaps = {
  get: {
    ...connectMaps.get,
    "learn.skills": { cap: "skills.page", input: () => ({}), out: skillsOut },
    "learn.connectors": { cap: "plugins.connections.home", input: () => ({}), out: connectorsOut },
    "learn.versions": { cap: "skills.history", input: (x) => ({ skillId: i(x)["id"] }), out: versionsOut },
    "learn.record": { cap: "plugins.connections.home", input: () => ({}), out: recordOut },
    "learn.probe": {
      cap: "plugins.registry.search", input: (x) => ({ q: i(x)["name"], limit: 1 }),
      out: (a, x): Probe => { const e = (a as { entries?: { remote?: { url: string } }[] } | null)?.entries?.[0]; return { name: String(i(x)["name"]), addr: String(i(x)["addr"] || e?.remote?.url || i(x)["name"]), tools: [], unknown: true }; },
    },
  },
  act: {
    ...connectMaps.act,
    "learn.skill.state": act("skills.mine.set", (x) => (x["state"] === "trial" ? refuse("Testing") : { skillId: x["id"], enabled: x["state"] !== "retired" })),
    "learn.skill.decide": act("skills.shared.decide", (x) => ({ skillId: x["id"], decision: x["state"] === "retired" ? "not_now" : "add" })),
    "learn.skill.reach": act("skills.share", (x) => (x["reach"] === "everyone" ? { skillId: x["id"], space: true } : x["reach"] === "me" ? { skillId: x["id"], stop: true } : refuse("Sharing with some people from here"))),
    "learn.skill.agent": act("skills.mine.set", (x) => ({ skillId: x["id"], agents: x["agents"] })),
    "learn.skill.restore": act("skills.undo", (x) => (x["previous"] === true ? { skillId: x["id"] } : refuse("Restoring an older version than the last"))),
    "learn.connector.state": act("plugins.connection.update", (x) => ({ connectionId: x["id"], enabled: x["state"] !== "retired" })),
    "learn.connector.reach": act("plugins.connection.update", (x) => ({ connectionId: x["id"], share: x["reach"] === "everyone" ? ["everyone"] : [] })),
    "learn.connect": act("plugins.connection.add_mine", (x) => ({ name: String(x["name"]).toLowerCase().replace(/[^a-z0-9]+/g, "-"), title: x["name"], url: x["addr"], auth: "oauth", source: "paste" }), (a) => ({ ok: true, id: (a as { connection: { connectionId: string } }).connection.connectionId })),
  },
};
