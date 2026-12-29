// What each arrow of the breadcrumb opens: only what the server already gave this person, the last used first. Pure, so the rules are tested without a browser.
import { knownName } from "../faces/shapes.ts";
import type { ChatRow } from "./chat-list.ts";
import type { Ask, Project } from "./types.ts";

export interface PathRow {
  name: string;
  /** What opens it: a window kind, with the thing and the part of it. */
  kind: string;
  id?: string | undefined;
  view?: string | undefined;
  /** A heading it stands under. */
  group?: string | undefined;
  icon?: string | undefined;
  /** An agent at work in it, by id. */
  face?: string | undefined;
  asks?: boolean | undefined;
  /** It is where the person is. */
  here?: boolean | undefined;
}

/** The one chat with an agent and the threads beside it, as the server lists them. */
export interface AgentThreads {
  main?: string | undefined;
  threads: ReadonlyArray<{ id: string; title: string; state: "needs" | "working" | "open" | "done" }>;
}

export interface RowFacts {
  projects: readonly Project[];
  chats: readonly ChatRow[];
  /** The threads of the agent whose list was pressed. */
  theirs?: AgentThreads | undefined;
  /** The chats an agent is working in right now. */
  working: readonly string[];
  asks: readonly Ask[];
  /** Window keys looked at, oldest first. */
  visited: readonly string[];
  /** The places of Vyre that open here: window kind, its words and its icon. */
  places: ReadonlyArray<{ kind: string; name: string; icon: string }>;
  /** Where the person is: the project and the chat of the window in front. */
  at?: { project?: string | undefined; chat?: string | undefined } | undefined;
}

const askedIn = (f: RowFacts, chat: string): boolean => f.asks.some((a) => (a.chat ?? a.readIn?.threadId) === chat);

const chatRow = (f: RowFacts, c: ChatRow, name: string, to: Pick<PathRow, "kind" | "id" | "view">): PathRow => ({
  name,
  ...to,
  icon: "compose",
  ...(f.working.includes(c.id) && c.agents[0] ? { face: c.agents[0] } : {}),
  ...(askedIn(f, c.id) ? { asks: true } : {}),
  ...(f.at?.chat === c.id ? { here: true } : {}),
});

/** Newest visit first; the ones never looked at keep their order. */
function lastUsed(projects: readonly Project[], visited: readonly string[]): Project[] {
  const when = (p: Project): number => visited.lastIndexOf("room." + p.id);
  return [...projects].sort((a, b) => when(b) - when(a));
}

/** The chat with the agent first, under their name; then what needs you, what is being worked on, the rest, and what is finished. */
function agentRows(agent: string, f: RowFacts): PathRow[] {
  const theirs = f.theirs;
  if (!theirs) return [];
  const row = (id: string, name: string): PathRow => ({ name, kind: "chat", id, icon: "compose", ...(f.at?.chat === id || f.at?.chat === "c:" + id ? { here: true } : {}) });
  const rank = { needs: 0, working: 1, open: 2, done: 3 };
  const rows = theirs.threads.filter((t) => t.id !== theirs.main).sort((a, b) => rank[a.state] - rank[b.state]).map((t): PathRow => ({
    ...row(t.id, t.title || "New chat"),
    ...(t.state === "working" ? { face: agent } : {}),
    ...(t.state === "needs" ? { asks: true } : {}),
    ...(t.state === "done" ? { group: "Finished" } : {}),
  }));
  return theirs.main ? [row(theirs.main, knownName(agent) ?? "Main chat"), ...rows] : rows;
}

export function pathRows(menu: string, f: RowFacts): PathRow[] {
  const at = menu.indexOf(":");
  const [of, id] = at < 0 ? [menu, ""] : [menu.slice(0, at), menu.slice(at + 1)];
  if (of === "in") {
    const p = f.projects.find((x) => x.id === id);
    if (!p) return [];
    const mine = f.chats.filter((c) => c.projectId !== undefined && (c.projectId === p.projectId || c.projectId === p.id));
    return [...mine].sort((a, b) => Number(b.mainOf !== undefined) - Number(a.mainOf !== undefined)).map((c) => {
      const main = c.mainOf !== undefined;
      const row = chatRow(f, c, main ? "Main chat" : c.title, { kind: "project", id: p.id, view: c.id });
      return main && f.at?.project === p.id && !f.at.chat ? { ...row, here: true } : row;
    });
  }
  if (of === "with") return agentRows(id, f);
  if (of !== "root") return [];
  const projects = lastUsed(f.projects, f.visited).map((p): PathRow => ({
    name: p.title,
    kind: "project",
    id: p.id,
    group: "Projects",
    icon: "folder",
    ...(p.ask || f.asks.some((a) => a.project === p.id || a.project === p.projectId) ? { asks: true } : {}),
    ...(f.at?.project === p.id ? { here: true } : {}),
  }));
  return [...projects, ...f.places.map((x): PathRow => ({ name: x.name, kind: x.kind, icon: x.icon, group: "Go to" }))];
}
