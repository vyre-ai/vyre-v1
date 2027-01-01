// What the Team screens hold and how it is read. A read that fails leaves that part out; only the list and the profile itself can fail the screen.
import type { SurfaceData } from "../surface.ts";
import type { Chat, Line, Member, Model, Named, Presence, Profile, Skill, Standing, Waiting } from "./queries.ts";

export interface Person {
  id: string;
  name: string;
  suspended?: boolean;
  /** the owner of the Space, who cannot be suspended */
  owner?: boolean;
  /** absent: it could not be read, so nothing is said about whether they are here */
  presence?: Presence;
}
export interface Everyone {
  members: Member[];
  people: Person[];
  me: string;
  /** an owner or admin of the Space, who may look after any agent */
  admin: boolean;
  /** what waits for this person; null: it could not be read, so nothing is said about it */
  asks: Waiting[] | null;
  /** the chats agents are working in, latest first */
  busy: { title: string; agents: string[] }[];
}
export interface Sheet {
  who: Profile;
  lines: Line[];
  skills: Skill[];
  taught: string[];
  chats: Chat[];
  /** the projects it works in; null: not read, so nothing is said about them */
  projects: Named[] | null;
}

/** The models it can be given, or that they could not be read: said in the list itself, with Try again. */
export const readModels = async (data: SurfaceData, id: string): Promise<Model[] | "failed"> => (await orElse<{ models?: Model[] }>(data.get("team.models", { id }), {})).models ?? "failed";

const orElse = async <T>(read: Promise<unknown>, none: T): Promise<T> => {
  const v = await read.catch(() => null); // standard-ok: an extra part that cannot be read is left out
  return (v as T | null) ?? none;
};

export async function loadEveryone(data: SurfaceData): Promise<Everyone> {
  const [list, me, account, active, suspended, asks, busy, presence, principals] = await Promise.all([
    data.get("team.list", {}),
    orElse<{ id?: string }>(data.get("session.me"), {}),
    orElse<{ role?: string }>(data.get("team.account"), {}),
    orElse<{ people?: Standing[] }>(data.get("team.active", {}), {}),
    orElse<{ people?: Standing[] }>(data.get("team.suspended", {}), {}),
    orElse<{ asks?: Waiting[] } | null>(data.get("team.asks", {}), null),
    orElse<{ chats?: Everyone["busy"] }>(data.get("team.busy", {}), {}),
    orElse<{ people?: Presence[] }>(data.get("team.presence", {}), {}),
    orElse<{ id: string; name: string; kind?: string }[]>(data.get("session.principals"), []),
  ]);
  const members = (list as { members?: Member[] } | null)?.members;
  if (!members) throw new Error("no team list");
  const agents = new Set(members.map((m) => m.id));
  const owners = new Set((active.people ?? []).filter((p) => p.owner).map((p) => p.id));
  const out = suspended.people ?? [];
  const people: Person[] = principals
    .filter((p) => (p.kind ?? "person") === "person" && !agents.has(p.id) && !out.some((x) => x.id === p.id))
    .map((p) => {
      const seen = presence.people?.find((x) => x.personId === p.id);
      return { id: p.id, name: p.name, ...(owners.has(p.id) ? { owner: true } : {}), ...(seen ? { presence: seen } : {}) };
    })
    .concat(out.map((p) => ({ id: p.id, name: p.name, suspended: true })));
  return { members, people, me: me.id ?? "", admin: /^(owner|admin)$/i.test(account.role ?? ""), asks: asks?.asks ?? null, busy: busy.chats ?? [] };
}

/** A chat with its project named and what waits in it. */
const placed = (c: Chat, names: Record<string, string>, asks: { thread: string; text: string }[]): Chat => {
  const project = c.projectId ? names[c.projectId] : undefined;
  const ask = asks.find((a) => a.thread === c.id)?.text;
  return { ...c, ...(project ? { project } : {}), ...(ask ? { ask } : {}) };
};

export async function loadSheet(data: SurfaceData, id: string): Promise<Sheet> {
  const input = { id };
  const [who, lines, skills, taught, chats, projects, asks, works] = await Promise.all([
    data.get("team.profile", input),
    orElse<{ lines?: Line[] }>(data.get("team.lines", input), {}),
    orElse<{ skills?: Skill[] }>(data.get("team.skills", input), {}),
    orElse<{ lines?: string[] }>(data.get("team.taught", input), {}),
    orElse<{ chats?: Chat[] }>(data.get("team.chats", input), {}),
    orElse<{ names?: Record<string, string> }>(data.get("team.projects", {}), {}),
    orElse<{ asks?: { thread: string; text: string }[] }>(data.get("team.asks", {}), {}),
    orElse<{ projects?: Named[] }>(data.get("team.in_projects", input), {}),
  ]);
  if (!who) throw new Error("no profile");
  return { who: who as Profile, lines: lines.lines ?? [], skills: skills.skills ?? [], taught: taught.lines ?? [], chats: (chats.chats ?? []).map((c) => placed(c, projects.names ?? {}, asks.asks ?? [])), projects: works.projects ?? null };
}
