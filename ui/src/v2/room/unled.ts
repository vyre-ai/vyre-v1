// A project nobody leads: which message is waiting for an answer, which agents can be picked, and what picking one does (they lead, and answer that message). The drawing is in side.ts.
import { mentionsIn } from "../../../../lib/ask-agent.ts";
import { loadProject } from "./project-data.ts";
import type { Person } from "./queries.ts";
import type { SurfaceData } from "../surface.ts";
import type { RoomState } from "./view.ts";

/** Your own newest message, when nobody leads and so no agent will answer it; else null. */
export function waitingForLead(s: RoomState): string | null {
  const v = s.view;
  if (!s.project || !v || !s.composer || s.composer.lead || v.live || s.live) return null;
  if (s.threads.some((t) => t.id === v.thread.id && t.status === "done")) return null;
  const last = v.messages[v.messages.length - 1];
  if (last?.k !== "m" || last.by !== s.me || last.taken) return null;
  // a thread carries on from it: the answer comes there
  if (s.threads.some((t) => t.from?.message === last.id)) return null;
  const known = [...s.people.values()].map((p) => ({ id: p.id, name: p.name, kind: p.agent ? ("agent" as const) : ("person" as const) }));
  return mentionsIn(last.text, known).length ? null : last.id;
}

/** Every agent the person may use, the project's own first. */
export function canLead(s: RoomState): Person[] {
  const team = new Set(s.project?.team ?? []);
  const agents = [...s.people.values()].filter((p) => p.agent && !p.closed);
  return [...agents.filter((p) => team.has(p.id)), ...agents.filter((p) => !team.has(p.id))];
}

/** The agent leads the project, then is asked to answer the message that waited. Somebody else may have picked a lead since this screen was read: that one stays, and is offered instead. A refusal changes nothing. */
export async function pickFirstLead(data: SurfaceData, s: RoomState, agent: string): Promise<void> {
  const thread = s.view?.thread.id;
  const message = waitingForLead(s);
  if (!s.project || !thread || !message) return;
  const p = await loadProject(data, s.project.id);
  if (!p) throw Object.assign(new Error("project not read"), { sentence: "Couldn’t see who leads this project. Try again." });
  const taken = p.lead !== "";
  if (!taken) await data.act("room.project.lead", { project: p.id, agent });
  const lead = taken ? p.lead : agent;
  s.project = { ...p, lead, team: p.team.includes(lead) ? p.team : [lead, ...p.team] };
  // the person went to another chat meanwhile: nothing is asked there
  if (s.view?.thread.id !== thread) return;
  if (s.composer) s.composer = { ...s.composer, lead };
  s.unasked = { message, agent: lead };
  if (!taken || lead === agent) await askLead(data, s);
}

/** Asks the project's lead to answer the message that waited. When that fails the offer stays, to press again. */
export async function askLead(data: SurfaceData, s: RoomState): Promise<void> {
  const thread = s.view?.thread.id;
  const wait = s.unasked;
  if (!thread || !wait) return;
  s.unasked = null; // at once: a second press does not ask twice
  try {
    await data.act("room.ask", { thread, message: wait.message, agent: wait.agent, name: s.people.get(wait.agent)?.name ?? "", me: s.me });
  } catch (e) {
    s.unasked = wait;
    throw e;
  }
}
