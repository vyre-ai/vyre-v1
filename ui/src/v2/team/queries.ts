// Every read and action of the Team screen, an agent\x27s profile and New agent. People come from the built-in session.principals, so they are not listed here.
export interface Member {
  id: string;
  name: string;
  role: string;
  team?: string;
  /** the stored face seed: draw with this, not the id, so no two agents look alike and a team wears one colour */
  face: string;
  /** who made it */
  ownerId: string;
  status: string;
  /** an app that joined from outside Vyre */
  outside: boolean;
  /** the person\x27s private assistant */
  assistant: boolean;
}
/** Something that waits for this person: the chat it was asked in (empty: none) and the agent that waits, when one does. */
export interface Waiting {
  thread: string;
  text: string;
  by?: string;
  kind?: string;
}
export interface Profile extends Member {
  model?: string;
  computer: boolean;
  voice?: string;
  tools: { allowed: string[]; denied: string[] };
  vaultKeys: string[];
  pausedReason?: string;
}
export interface Line {
  act: string;
  title: string;
  asks: boolean;
  /** why a press cannot move it */
  locked?: string;
  /** when "Does by itself" ends */
  until?: number;
  /** it asks, except here */
  still?: string;
}
export interface Skill {
  name: string;
  summary: string;
  own: boolean;
}
/** A model that can be picked for an agent. */
export interface Model {
  id: string;
  /** the vendor's own short name for it, when a saved choice may use that */
  alias?: string;
}
/** A project, by its id and name. */
export interface Named {
  id: string;
  name: string;
}
export interface Draft {
  role: string;
  team?: string;
  instructions?: string;
  /** false: no AI account answered, so the sentence is the role */
  drafted: boolean;
  similar: { id: string; name: string; role: string }[];
}
/** A chat that has this agent in it, latest first. */
export interface Chat {
  id: string;
  title: string;
  line: string;
  /** who wrote that line, when it was not this agent */
  by?: string;
  at: number;
  working: boolean;
  /** the person\x27s one main chat with this agent */
  main: boolean;
  /** others are in it too */
  shared: boolean;
  /** the other people in it */
  with: string[];
  projectId?: string;
  /** the project\x27s name, when it could be read */
  project?: string;
  /** what waits for this person in it */
  ask?: string;
}
/** A job this agent finished. */
export interface Job {
  id: string;
  title: string;
  line: string;
  at: number;
  /** the chat it was done in, when there is one */
  thread?: string;
}
export interface Jobs {
  jobs: Job[];
  total: number;
  next?: string;
}
/** What this agent wrote in the Forum, newest first, and how much there is of it: only what this person may read. */
export interface Did {
  posts: number;
  answers: number;
  thanks: number;
  did: { id: string; text: string; answer: boolean; place: "everyone" | "project" | "me" | "topic"; topic?: string; projectId?: string; thanks: number; at: number }[];
  next?: string;
}
export interface NewAgent {
  /** empty: the agent goes by its role */
  name: string;
  role: string;
  team?: string;
  instructions?: string;
  /** the face, when a person picked its colour; otherwise the server makes one */
  face?: string;
  model?: string;
  computer?: boolean;
  onlyMe?: boolean;
  key: string;
}

/** Someone in the Space as members.list answers. */
export interface Standing {
  id: string;
  name: string;
  owner: boolean;
}

/** Whether someone is around, as devices.presence answers. `away` is their own choice, `offline` is no device seen lately. */
export interface Presence {
  personId: string;
  state: "online" | "away" | "offline";
  lastSeenAt?: number;
}

export interface Queries {
  "team.presence": { in: Record<string, never>; out: { people: Presence[] } };
  "team.active": { in: Record<string, never>; out: { people: Standing[] } };
  "team.suspended": { in: Record<string, never>; out: { people: Standing[] } };
  "team.list": { in: Record<string, never>; out: { members: Member[] } };
  "team.account": { in: void; out: { role: string } };
  "team.profile": { in: { id: string }; out: Profile };
  "team.lines": { in: { id: string }; out: { lines: Line[] } };
  "team.skills": { in: { id: string }; out: { skills: Skill[] } };
  "team.models": { in: { id: string }; out: { models: Model[] } };
  "team.taught": { in: { id: string }; out: { lines: string[] } };
  "team.chats": { in: { id: string }; out: { chats: Chat[] } };
  "team.jobs": { in: { id: string; cursor?: string }; out: Jobs };
  "team.did": { in: { id: string; cursor?: string }; out: Did };
  "team.projects": { in: Record<string, never>; out: { names: Record<string, string> } };
  /** the open projects this agent works in, of those this person can see */
  "team.in_projects": { in: { id: string }; out: { projects: Named[] } };
  /** the projects it is not in and this person may add it to */
  "team.free_projects": { in: { id: string }; out: { projects: Named[] } };
  /** what waits for this person, by the chat it is asked in */
  "team.asks": { in: Record<string, never>; out: { asks: Waiting[] } };
  "team.busy": { in: Record<string, never>; out: { chats: { title: string; agents: string[] }[] } };
  /** the line that lets a Claude Code on someone's computer join this Space */
  "team.join_line": { in: Record<string, never>; out: { url: string; claudeCode: string } };
  /** An app that asked to join since the line was read: it waits for a yes. */
  "team.waiting": { in: Record<string, never>; out: { asking: boolean } };
}
export interface Actions {
  "team.draft": { in: { sentence: string }; out: Draft };
  /** what an agent made from a chat takes over from it, for a person to read and correct */
  "team.draft_from": { in: { threadId: string }; out: { role?: string; instructions?: string; drafted: boolean } };
  "team.create": { in: NewAgent; out: { id: string } };
  /** the new agent's first words, in the chat they are said in */
  "team.hello": { in: { id: string }; out: { threadId: string } };
  "team.role": { in: { id: string; role: string }; out: { ok: true } };
  "team.join": { in: { id: string; team: string }; out: { ok: true } };
  "team.line": { in: { id: string; act: string; asks: boolean }; out: { ok: true } };
  /** an empty model goes back to the usual one */
  "team.model": { in: { id: string; model: string }; out: { ok: true } };
  "team.project_add": { in: { id: string; project: string }; out: { ok: true } };
  "team.rename": { in: { id: string; name: string }; out: { ok: true } };
  "team.face": { in: { id: string; face: string }; out: { ok: true } };
  "team.voice": { in: { id: string; voice: string }; out: { ok: true } };
  "team.teach": { in: { id: string; line: string }; out: { ok: true } };
  "team.forget": { in: { id: string; line: string }; out: { ok: true } };
  "team.pause": { in: { id: string }; out: { ok: true } };
  "team.resume": { in: { id: string }; out: { ok: true } };
  "team.remove": { in: { id: string }; out: { ok: true } };
  "team.suspend": { in: { id: string }; out: { ok: true } };
  "team.letback": { in: { id: string }; out: { ok: true } };
  /** the person\x27s main chat with the agent, found or made */
  "team.main": { in: { id: string }; out: { threadId: string } };
  "team.post": { in: { threadId: string; text: string; key: string }; out: { ok: true } };
}
