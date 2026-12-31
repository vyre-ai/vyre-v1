// The live map of the Team screen, profiles and New agent: each name in queries.ts to one capability.
import type { CapMap } from "../../../../generated/types.ts";
import { sentenceOf, waiter } from "../shell/live.ts";
import { projectMaps } from "./projects.ts";
import { knowFaces } from "../faces/shapes.ts";
import type { LiveCall, LiveMaps } from "../provider/types.ts";
import type { Chat, Did, Draft, Jobs, Line, Member, Model, NewAgent, Profile, Skill, Standing, Waiting } from "./queries.ts";

type Agent = CapMap["agents.get"]["out"]["agent"];
const MAX_NAME = 60;
const OWNER_ROLE = "rol_owner";

const member = (a: Agent): Member => ({
  id: a.agentId,
  name: a.name,
  role: a.role ?? "",
  ...(a.team !== undefined ? { team: a.team } : {}),
  face: a.face,
  ownerId: a.ownerId,
  status: a.status,
  outside: a.runtime === "outside",
  assistant: a.kind === "assistant",
});
const profile = (a: Agent): Profile => ({
  ...member(a),
  ...(a.model !== undefined ? { model: a.model } : {}),
  computer: a.hasComputer,
  ...(a.voice !== undefined ? { voice: a.voice } : {}),
  tools: { allowed: a.toolsAllowed, denied: a.toolsDenied },
  vaultKeys: a.vaultKeys,
  ...(a.pausedReason !== undefined ? { pausedReason: a.pausedReason } : {}),
});

/** The name as it is sent: the characters a name may not hold are dropped. A description is never made into a name. */
export const nameFor = (n: Pick<NewAgent, "name">): string =>
  n.name.trim().replace(/[\\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[. ]+/, "").slice(0, MAX_NAME).trim();

const oneLineRole = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, 200);
const createInput = (i: unknown): CapMap["agents.create"]["in"] => {
  const n = i as NewAgent;
  return {
    name: nameFor(n),
    role: oneLineRole(n.role),
    ...(n.team?.trim() ? { team: n.team.trim() } : {}),
    ...(n.instructions?.trim() ? { instructions: n.instructions.trim() } : {}),
    ...(n.face ? { face: n.face } : {}),
    ...(n.model ? { model: n.model } : {}),
    ...(n.computer ? { computer: true } : {}),
    ...(n.onlyMe ? { sharing: "me" as const } : {}),
    idempotencyKey: n.key,
  };
};
/** chat.recent to the chats that hold this agent, latest first. */
export function chatsOf(answer: unknown, input?: unknown): { chats: Chat[] } {
  const id = (input as { id?: string } | undefined)?.id ?? "";
  const a = answer as CapMap["chat.recent"]["out"];
  const rows = [...a.starred, ...a.today, ...a.yesterday, ...a.earlier];
  const chats = rows.filter((r) => r.agents.includes(id)).sort((x, y) => y.lastAt - x.lastAt);
  return {
    chats: chats.map((r) => {
      const more = r as { people?: string[]; projectId?: string; mainWith?: string; previewBy?: string };
      const others = more.people ?? [];
      return { id: r.threadId, title: r.title, line: r.preview ?? "", at: r.lastAt, working: r.working, main: more.mainWith === id, shared: r.kind === "channel" || others.length > 0, with: others, ...(more.previewBy && more.previewBy !== id ? { by: more.previewBy } : {}), ...(more.projectId ? { projectId: more.projectId } : {}) };
    }),
  };
}
/** tasks.needs_you to what waits: the chat that asked, else the task's own, and the agent that waits. */
export function asksByChat(answer: unknown): { asks: Waiting[] } {
  const items = (answer as { items?: { task?: Record<string, unknown> }[] }).items ?? [];
  return {
    asks: items.map((it) => {
      const t = it.task ?? {};
      const { by } = waiter(t);
      return { thread: String(t["askThreadId"] || t["threadId"] || ""), text: sentenceOf(t), ...(by ? { by } : {}), ...(t["kind"] ? { kind: String(t["kind"]) } : {}) };
    }),
  };
}
/** chat.recent to the chats in which an agent is working now, latest first. */
export function busyOf(answer: unknown): { chats: { title: string; agents: string[] }[] } {
  const a = answer as CapMap["chat.recent"]["out"];
  const rows = [...a.starred, ...a.today, ...a.yesterday, ...a.earlier].filter((r) => r.working).sort((x, y) => y.lastAt - x.lastAt);
  return { chats: rows.map((r) => ({ title: r.title, agents: r.agents })) };
}
/** automations.list to how many are switched on. `more`: the list did not fit in one answer. */
export function autosOn(answer: unknown): { on: number; more: boolean } {
  const a = answer as CapMap["automations.list"]["out"];
  return { on: a.automations.filter((x) => x.status === "on").length, more: !!a.next };
}
/** Kept out by the Space's rule or not signed in: never offered. Busy or not yet checked ones can be picked. */
const PICKABLE: ReadonlySet<string> = new Set(["checking", "not_checked", "slow", "usage_limit"]);

/** The models an agent can be given: of the one account it always runs on, else of the accounts the Space holds, else (none) of the person's own. */
async function modelsOf(answer: unknown, input: unknown, _also: unknown, call?: LiveCall): Promise<{ models: Model[] }> {
  // an agent still being made has no account of its own yet
  const agent = (input as { id: string }).id ? ((await call!("agents.get", who(input))) as CapMap["agents.get"]["out"]).agent : undefined;
  const ready = (answer as CapMap["engine.accounts.list"]["out"]).accounts.filter((x) => (x.status === "ok" || x.status === "untested") && x.usable !== false);
  const pin = agent?.accountPolicy === "key" ? agent.accountKey : undefined;
  const shared = ready.filter((x) => !x.mine);
  const from = pin ? ready.filter((x) => x.ref === pin || x.aliases?.includes(pin)) : shared.length ? shared : ready;
  const reads = await Promise.allSettled(from.map((x) => call!("engine.models.list", { accountRef: x.ref })));
  // one account that cannot be read is left out; when none can, the list could not be read
  const lost = reads.find((r) => r.status === "rejected");
  if (lost && reads.every((r) => r.status === "rejected")) throw lost.reason;
  const found = new Map<string, Model>();
  for (const r of reads) {
    if (r.status !== "fulfilled") continue;
    for (const m of (r.value as CapMap["engine.models.list"]["out"]).models) {
      if (!m.allowed && !PICKABLE.has(m.reason ?? "")) continue;
      found.set(m.model, { id: m.model, ...(m.alias ? { alias: m.alias } : {}) });
    }
  }
  return { models: [...found.values()] };
}
const from = (i: unknown): { cursor?: string } => {
  const { cursor } = i as { cursor?: string };
  return cursor ? { cursor } : {};
};
function jobsOf(answer: unknown): Jobs {
  const a = answer as CapMap["tasks.list"]["out"];
  return {
    jobs: a.tasks.map((t) => {
      const thread = t.threadId ?? t.askThreadId;
      return { id: t.id, title: t.title, line: t.summary ?? "", at: t.updatedAt, ...(thread ? { thread } : {}) };
    }),
    total: a.total ?? a.tasks.length,
    ...(a.next ? { next: a.next } : {}),
  };
}
function didOf(answer: unknown): Did {
  const a = answer as CapMap["forum.did"]["out"];
  return {
    posts: a.posts,
    answers: a.answers,
    thanks: a.thanks,
    did: a.did.map((p) => ({ id: p.postId, text: p.body, answer: !!p.parentId, place: p.place, ...(p.topic ? { topic: p.topic.name } : {}), ...(p.projectId ? { projectId: p.projectId } : {}), thanks: p.reactions.find((r) => r.reaction === "thanks")?.count ?? 0, at: p.createdAt })),
    ...(a.next ? { next: a.next } : {}),
  };
}
const who = (i: unknown): { agentId: string } => ({ agentId: (i as { id: string }).id });
const whom = (i: unknown): { personId: string } => ({ personId: (i as { id: string }).id });
const done = (): { ok: true } => ({ ok: true });

const standing = (a: unknown): { people: Standing[] } => ({
  people: (a as CapMap["members.list"]["out"]).people.map((p) => ({ id: p.id, name: p.name, owner: p.roles.includes(OWNER_ROLE) })),
});

export const maps: LiveMaps = {
  get: {
    ...projectMaps.get,
    "team.active": { cap: "members.list", input: () => ({ limit: 500 }), out: standing },
    "team.suspended": { cap: "members.list", input: () => ({ status: "suspended", limit: 500 }), out: standing },
    "team.list": { cap: "agents.list", input: () => ({ limit: 500 }), out: (a) => {
        const rows = (a as CapMap["agents.list"]["out"]).agents;
        knowFaces(rows);
        return { members: rows.map(member) };
      },
    },
    "team.account": { cap: "spaces.switcher", out: (a) => ({ role: (a as CapMap["spaces.switcher"]["out"]).role }) },
    "team.profile": { cap: "agents.get", input: who, out: (a) => profile((a as CapMap["agents.get"]["out"]).agent) },
    "team.lines": { cap: "gate.agent_lines.get", input: who, out: (a) => ({ lines: (a as CapMap["gate.agent_lines.get"]["out"]).lines as Line[] }) },
    "team.skills": {
      cap: "skills.list",
      input: who,
      // what this agent wrote or was given: the built-in skills every agent carries are not its own progress
      out: (a) => ({ skills: (a as CapMap["skills.list"]["out"]).skills.filter((s) => s.tier !== "builtin").map((s): Skill => ({ name: s.name, summary: s.description, own: s.tier === "agent" })) }),
    },
    "team.models": { cap: "engine.accounts.list", input: () => ({ place: "chat" }), out: modelsOf },
    "team.taught": { cap: "agents.instruction.list", input: who },
    "team.chats": { cap: "chat.recent", input: () => ({ filter: "all" }), out: chatsOf },
    "team.jobs": {
      cap: "tasks.list",
      input: (i) => ({ scope: "all", states: ["done"], assignee: { kind: "agent", id: (i as { id: string }).id }, limit: 100, ...from(i) }),
      out: jobsOf,
    },
    "team.did": { cap: "forum.did", input: (i) => ({ ...who(i), limit: 20, ...from(i) }), out: didOf },
    "team.projects": {
      cap: "projects.list",
      input: () => ({ limit: 200 }),
      out: (a) => ({ names: Object.fromEntries((a as CapMap["projects.list"]["out"]).projects.map((p) => [p.projectId, p.title])) }),
    },
    "team.asks": { cap: "tasks.needs_you", input: () => ({ limit: 50 }), out: asksByChat },
    "team.busy": { cap: "chat.recent", input: () => ({ filter: "all" }), out: busyOf },
    "team.autos": { cap: "automations.list", input: () => ({ limit: 200 }), out: autosOn },
    "team.join_line": { cap: "mcp.connected.link", input: () => ({}) },
    "team.waiting": { cap: "mcp.oauth.waiting", input: () => ({}) },
  },
  act: {
    ...projectMaps.act,
    "team.draft_from": { cap: "agents.draft_from_chat" },
    "team.draft": {
      cap: "agents.draft",
      out: (a) => {
        const d = a as CapMap["agents.draft"]["out"];
        return { ...d, similar: d.similar.map((s) => ({ id: s.agentId, name: s.name, role: s.role ?? "" })) } satisfies Draft;
      },
    },
    "team.create": { cap: "agents.create", input: createInput, out: (a) => ({ id: (a as CapMap["agents.create"]["out"]).agent.agentId }) },
    "team.hello": { cap: "engine.hello", input: who, out: (a) => ({ threadId: (a as CapMap["engine.hello"]["out"]).threadId }) },
    "team.role": { cap: "agents.role_line.set", input: (i) => ({ ...who(i), description: oneLineRole((i as { role: string }).role) }), out: done },
    "team.join": { cap: "agents.team.set", input: (i) => ({ ...who(i), team: (i as { team: string }).team }), out: done },
    "team.line": { cap: "gate.agent_lines.set", input: (i) => ({ ...who(i), act: (i as { act: string }).act, asks: (i as { asks: boolean }).asks }), out: done },
    "team.rename": { cap: "agents.update", input: (i) => ({ ...who(i), patch: { name: (i as { name: string }).name } }), out: done },
    "team.face": { cap: "agents.update", input: (i) => ({ ...who(i), patch: { face: (i as { face: string }).face } }), out: done },
    "team.voice": { cap: "agents.update", input: (i) => ({ ...who(i), patch: { voice: (i as { voice: string }).voice } }), out: done },
    "team.model": { cap: "agents.update", input: (i) => ({ ...who(i), patch: { model: (i as { model: string }).model || null } }), out: done },
    "team.teach": { cap: "agents.instruction.append", input: (i) => ({ ...who(i), line: (i as { line: string }).line }), out: done },
    "team.forget": { cap: "agents.instruction.remove", input: (i) => ({ ...who(i), line: (i as { line: string }).line }), out: done },
    "team.pause": { cap: "agents.pause", input: who, out: done },
    "team.resume": { cap: "agents.resume", input: who, out: done },
    "team.remove": { cap: "agents.delete", input: who, out: done },
    "team.suspend": { cap: "members.suspend", input: whom, out: done },
    "team.letback": { cap: "members.reactivate", input: whom, out: done },
    "team.main": { cap: "threads.main", input: who, out: (a) => ({ threadId: (a as CapMap["threads.main"]["out"]).thread.threadId }) },
    "team.post": {
      cap: "chat.post",
      input: (i) => {
        const p = i as { threadId: string; text: string; key: string };
        return { threadId: p.threadId, body: p.text, idempotencyKey: p.key };
      },
      out: done,
    },
  },
};
