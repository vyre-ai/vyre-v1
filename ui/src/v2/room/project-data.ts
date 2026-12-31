// What the room knows about the project it is opened on: its main chat, its team and lead, its files, and its threads. A window opens with a goal's id (or a project's), so this turns it into the project.
import { offersGoal } from "../goal/offer.ts";
import { headFor, colleagueOf } from "./model.ts";
import type { Composer, ProjectInfo, RoomHead, Thread } from "./queries.ts";
import type { RoomState } from "./view.ts";
import type { SurfaceData } from "../surface.ts";
import type { FilesOpen } from "../files-open.ts";
import { refusesMe } from "../provider/shut.ts";
import { deviceZone, offsetMinAt } from "../../../../lib/zones.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** A read the product cannot answer (or refuses) is "not there", never a failed room. */
const ask = (data: SurfaceData, name: string, input: unknown): Promise<unknown> => data.get(name, input).catch(() => null);

/** The project behind an id, or null for a chat opened alone and for an id that is no project. */
export async function loadProject(data: SurfaceData, id: string): Promise<ProjectInfo | null> {
  if (id.startsWith("c:")) return null;
  // a window opened with the project's own id has no goal behind it to read
  const goal = id.startsWith("prj_") ? {} : obj(await ask(data, "room.goal", { id }));
  const projectId = str(goal["projectId"]) || id;
  // a goal with no project: asking for a project by the goal's id is always refused
  if (projectId.startsWith("gol_")) return null;
  const record = obj(await ask(data, "room.record", { projectId }));
  if (!str(record["name"])) return null;
  // a project open to the whole company still reads for somebody taken out of its main chat: only the chat says so
  let shut = false;
  const [channel, team, files, filesOpen, goals, states, managers] = await Promise.all([
    str(record["channelId"]) ? data.get("room.channel", { channelId: record["channelId"] }).catch((e: unknown) => ((shut = refusesMe(e)), null)) : null,
    ask(data, "room.team", { projectId }),
    str(record["folderId"]) ? ask(data, "room.filecount", { folderId: record["folderId"] }) : null,
    str(record["folderId"]) ? ask(data, "room.files_open", { recordId: str(record["recordId"]), folderId: record["folderId"] }) : null,
    // only who runs the project is told how many goals it has; anyone else is refused, and is offered nothing
    ask(data, "room.goalcount", { projectId }),
    ask(data, "room.goalstates", { projectId }),
    ask(data, "room.managers", { projectId }),
  ]);
  const ch = obj(channel);
  const agents = Array.isArray(team) ? (team as string[]) : [];
  const lead = leadOfProject(channel, goal, record);
  return {
    id: projectId,
    name: str(record["name"]),
    main: str(ch["thread"]) || null,
    lead,
    team: lead && !agents.includes(lead) ? [lead, ...agents] : agents,
    files: typeof files === "number" ? files : null,
    ...(str(record["mark"]) ? { mark: str(record["mark"]) } : {}),
    ...(Array.isArray(managers) ? { managers: managers as string[] } : {}),
    ...(shut ? { shut: true as const } : {}),
    ...(filesOpen ? { filesOpen: filesOpen as FilesOpen } : {}),
    ...(offersGoal(goals as number | null, states as { status: string }[] | null) ? { noGoal: true as const } : {}),
    ...(str(record["folderId"]) ? { folderId: str(record["folderId"]) } : {}),
  };
}

/** Another icon for the project. A refusal leaves the old one. */
export async function chooseMark(data: SurfaceData, state: RoomState, mark: string): Promise<void> {
  const id = state.project?.id;
  if (!id) return;
  await data.act("room.mark", { project: id, mark });
  if (state.project?.id === id) state.project = { ...state.project, mark };
}

/** Who answers in a project. Its main chat decides; the goal and the record only speak when that chat could not be read: an agent they still name may no longer lead it. */
export function leadOfProject(channel: unknown, goal: unknown, record: unknown): string {
  return channel ? str(obj(channel)["lead"]) : str(obj(goal)["lead"]) || str(obj(record)["lead"]);
}

/** The main chat as a row: always there, never done, named for what it is. */
export function mainRow(p: ProjectInfo): Thread | null {
  return p.main ? { id: p.main, name: "Main chat", main: true, status: "active", state: "", faces: p.lead ? [p.lead] : [], moved: "", ...(p.lead ? { lead: p.lead } : {}) } : null;
}

/** Which query lists this window's threads, and with what: a project's own list, else the chats that carry this id. */
export function threadsQuery(p: ProjectInfo | null, id: string, now: number): { name: string; input: unknown } {
  return p ? { name: "room.project.threads", input: { projectId: p.id, tzOffsetMin: offsetMinAt(now, deviceZone()) } } : { name: "room.threads", input: { project: id } };
}

/** The head of a chat the product answers no head for: in a project it carries the project's own name. */
export function plainHead(p: ProjectInfo | null, id: string, th: Thread): RoomHead {
  const hd = headFor(id, th);
  return p?.name ? { ...hd, project: { ...hd.project, name: p.name, short: p.name } } : hd;
}

/** The message box when the product does not answer for it: a project says who leads it, or nobody. A chat that is just you and a colleague writes to the colleague. Else it is the chat's lead, or its only agent: with more and nobody leading, the box names none, because who answers is the server's to decide. With no chat to read, the first agent among the people. No model or account lists (GAPS.md). */
export function plainComposer(s: RoomState, p: ProjectInfo | null, id: string): Composer {
  const own = (id.startsWith("c:") ? s.threads.find((t) => t.id === id.slice(2)) : undefined) ?? s.threads[0];
  const to = p || !own ? "" : colleagueOf(own.faces, own.people, s.me);
  // a chat with no agent of yours in it names none: not an empty one, and not one with only somebody else's Assistant
  const open = own?.faces.filter((f) => !s.people.get(f)?.closed) ?? [];
  const leads = own?.lead && open.includes(own.lead) ? own.lead : open.length === 1 ? open[0]! : "";
  const lead = p ? p.lead : to ? "" : own ? leads : ([...s.people.values()].find((x) => x.agent)?.id ?? "");
  return { lead, ...(to ? { to } : {}), models: [], accounts: [], model: "", account: "" };
}

/** The list the room shows: the main chat first, then the project's threads. */
export function withMain(p: ProjectInfo | null, raw: unknown): unknown[] {
  const list = Array.isArray(raw) ? raw : [];
  const main = p ? mainRow(p) : null;
  return main ? [main, ...(list as Thread[]).filter((t) => t.id !== main.id)] : list;
}

/** Picking who leads, in the main chat and in a thread alike: that chat gets this one lead. (channels.agents.add would add the agent and leave the old lead in place.) A refusal leaves the lead as it was. */
export async function chooseLead(data: SurfaceData, state: RoomState, agent: string): Promise<void> {
  const v = state.view;
  const p = state.project;
  if (!v || !state.composer) return;
  const main = p?.main === v.thread.id;
  await data.act("room.lead", { thread: v.thread.id, agent });
  state.composer = { ...state.composer, lead: agent };
  if (main && p) state.project = { ...p, lead: agent };
}
