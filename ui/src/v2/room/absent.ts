// "Clara isn't in this chat" with Add, under your own message that called an agent who is not here. Only you see it, and nobody is added without the press.
// In a project's chat Add puts the agent on the project, with its files, by the same call and the same checks as the project's own page. Then it is asked to answer the message that named it.
import { whoName } from "../../../../lib/who.ts";
import type { SurfaceCtx } from "../surface.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { ThreadView } from "./queries.ts";
import type { RoomState } from "./view.ts";

export interface Absent {
  thread: string;
  message: string;
  agents: string[];
  /** set in a channel, where only its managers add */
  channel?: string;
  /** set in a project's chat, where only who may change its people adds */
  project?: string;
  mayAdd: boolean;
}

type Data = SurfaceCtx["data"];
type Said = { id: string; by: string; calls: string[] };

/** The newest of your messages that called an agent who is not in this chat. A computer and a phone find it the same way. */
export async function findAbsent(data: Data, me: string, isAgent: (id: string) => boolean, thread: string, messages: readonly { k: string; id?: string; by?: string; calls?: string[] }[]): Promise<Absent | null> {
  const mine = messages.flatMap((m): Said[] => (m.k === "m" && m.id && m.by === me && m.calls?.length ? [{ id: m.id, by: me, calls: m.calls }] : [])).reverse();
  if (!mine.length) return null;
  const here = (await data.get("room.here", { thread })) as { agents: string[]; channel?: string } | null;
  if (!here) return null;
  for (const m of mine) {
    const agents = m.calls.filter((id) => !here.agents.includes(id) && isAgent(id));
    if (!agents.length) continue;
    const channel = here.channel;
    // not read is not the same as no project: an Add that would only reach the chat is not offered then
    const project = channel === undefined ? null : ((await data.get("room.channel_project", { channel }).catch(() => undefined)) as { id: string; mayAdd: boolean } | null | undefined); // standard-ok: undefined means not read, and the line then comes without Add
    if (project) return { thread, message: m.id, agents, channel: channel!, project: project.id, mayAdd: project.mayAdd };
    const mayAdd = channel === undefined || (project === null && (await data.get("room.may_add", { channel, me }).catch(() => false)) === true); // not known: the line without Add, never silence
    return { thread, message: m.id, agents, mayAdd, ...(channel === undefined ? {} : { channel }) };
  }
  return null;
}

export async function addAbsent(data: Data, a: Absent, me: string, nameOf: (id: string) => string): Promise<void> {
  for (const agent of a.agents) {
    if (a.project !== undefined) await data.act("room.project.agent.add", { project: a.project, agent });
    else if (a.channel === undefined) await data.act("room.agent.add", { thread: a.thread, agent });
    else await data.act("room.channel.agent.add", { channel: a.channel, agent });
    await data.act("room.ask", { thread: a.thread, message: a.message, agent, name: nameOf(agent), me });
  }
}

export function absentWords(names: string[], inProject = false): string {
  const who = names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names[names.length - 1] : names[0];
  return who + (names.length > 1 ? " aren't" : " isn't") + (inProject ? " in this project" : " in this chat");
}

export function createAbsent(ctx: SurfaceCtx, s: RoomState, repaint: () => void, alive: () => boolean): { read(v: ThreadView | null): void; add(): Promise<void> } {
  let turn = 0;
  function read(v: ThreadView | null): void {
    const my = ++turn;
    // another chat's line never stays under this one
    if (s.absent && s.absent.thread !== v?.thread.id) s.absent = null;
    if (!v) return;
    // not read: no line, and the next look at the chat asks again
    void findAbsent(ctx.data, s.me, (id) => s.people.get(id)?.agent === true, v.thread.id, v.messages).then(
      (found) => {
        if (!alive() || my !== turn || JSON.stringify(found) === JSON.stringify(s.absent ?? null)) return;
        s.absent = found;
        repaint();
      },
      () => {},
    );
  }
  async function add(): Promise<void> {
    const a = s.absent;
    if (!a?.mayAdd) return;
    s.absent = null; // at once: a second press does not add twice
    repaint();
    try {
      await addAbsent(ctx.data, a, s.me, (id) => s.people.get(id)?.name ?? "");
    } catch (e) {
      s.absent = a;
      throw e;
    }
    read(s.view);
  }
  return { read, add };
}

export function absentView(s: RoomState, a: Absent): VNode {
  const names = a.agents.map((id) => whoName(id, s.people.get(id)?.name));
  return h(
    "div",
    { cls: "rm-unled rm-absent" },
    h("span", null, absentWords(names, a.project !== undefined)),
    a.mayAdd ? h("button", { cls: "ql", act: "choose", data: { kind: "add-absent" }, attrs: { type: "button", id: "rm-absent" } }, "Add") : null,
  );
}
