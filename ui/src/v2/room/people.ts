// Who is who in the room: the surface's own answer when the product has one, else the Space's principals (session.me, session.principals).
import type { Person } from "./queries.ts";
import type { SurfaceData } from "../surface.ts";

export async function readPeople(data: SurfaceData, project: string): Promise<{ people: Map<string, Person>; me: string; guest?: true }> {
  const raw = await data.get("room.people", { project });
  if (Array.isArray(raw)) {
    const list = raw as Person[];
    return { people: new Map(list.map((p) => [p.id, p])), me: list.find((p) => !p.agent)?.id ?? "" };
  }
  const [me, pr] = await Promise.all([data.get("session.me").catch(() => null), data.get("session.principals").catch(() => null)]);
  const meId = (me as { id?: string } | null)?.id ?? "";
  const list: Person[] = Array.isArray(pr) ? (pr as { id: string; name: string; kind?: string; private?: boolean; hidden?: boolean }[]).map((p) => ({ id: p.id, name: p.name, agent: p.kind === "agent", ...(p.private || p.hidden ? { closed: true } : {}) })) : [];
  if (meId && !list.some((p) => p.id === meId)) list.push({ id: meId, name: (me as { name?: string }).name ?? "You", agent: false });
  return { people: new Map(list.map((p) => [p.id, p])), me: meId, ...((me as { guest?: boolean } | null)?.guest === true ? { guest: true as const } : {}) };
}
