// "Clara isn't in this chat" with Add, under your own message that called an agent who is not here. Only you see it, and nobody is added without the press.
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
    const mayAdd = channel === undefined || (await data.get("room.may_add", { channel, me }).catch(() => false)) === true; // not known: the line without Add, never silence
    return { thread, message: m.id, agents, mayAdd, ...(channel === undefined ? {} : { channel }) };
  }
  return null;
}

export async function addAbsent(data: Data, a: Absent): Promise<void> {
  for (const agent of a.agents) {
    if (a.channel === undefined) await data.act("room.agent.add", { thread: a.thread, agent });
    else await data.act("room.channel.agent.add", { channel: a.channel, agent });
  }
}

export function absentWords(names: string[]): string {
  const who = names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names[names.length - 1] : names[0];
  return who + (names.length > 1 ? " aren't" : " isn't") + " in this chat";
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
      await addAbsent(ctx.data, a);
    } catch (e) {
      s.absent = a;
      throw e;
    }
    read(s.view);
  }
  return { read, add };
}

export function absentView(s: RoomState, a: Absent): VNode {
  const names = a.agents.map((id) => s.people.get(id)?.name ?? "An agent");
  return h(
    "div",
    { cls: "rm-unled rm-absent" },
    h("span", null, absentWords(names)),
    a.mayAdd ? h("button", { cls: "ql", act: "choose", data: { kind: "add-absent" }, attrs: { type: "button", id: "rm-absent" } }, "Add") : null,
  );
}
