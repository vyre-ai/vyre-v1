// A chat of the new room as one signed-in person has it open, on a booted server: what they read, and what they can press.
import type { Daemon } from "../../host/src/daemon/daemon.ts";
import { as } from "./people.ts";
import { createLiveProvider } from "../../ui/src/v2/provider/index.ts";
import type { LiveClient } from "../../ui/src/v2/provider/types.ts";
import { createTestClock } from "../../ui/src/v2/clock.ts";
import type { SurfaceCtx } from "../../ui/src/v2/surface.ts";
import { maps } from "../../ui/src/v2/room/live.ts";
import { createRoom } from "../../ui/src/v2/room/room.ts";
import { findAll, hasCls, textOf } from "../../ui/src/v2/room/vnode.ts";

export async function screen(d: Daemon, token: string, me: string, thread: string, agents: { id: string; name: string }[] = []) {
  const heard: (() => void)[] = [];
  const client = {
    changes: { subscribe: (l: () => void) => (heard.push(l), () => undefined) },
    session: { read: (k: string) => (k === "me" ? { id: me, name: "Me" } : k === "principals" ? agents.map((a) => ({ ...a, kind: "agent" })) : {}), subscribe: () => () => undefined },
    call: async (cap: string, input: Record<string, unknown>) => {
      const r = (await as(d, token)(cap, input)) as { status: number; data: { error?: { message?: string; code?: string } } };
      if (r.status >= 400) throw Object.assign(new Error(r.data.error?.message ?? cap), { code: r.data.error?.code });
      return r.data;
    },
  } as unknown as LiveClient;
  const clock = createTestClock(Date.now());
  const data = createLiveProvider(client, maps, clock);
  const ctx: SurfaceCtx = { view: "room", id: "c:" + thread, theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  const cards = () => findAll(room.tree(), (v) => hasCls(v, "askc"));
  const inCard = (tag: string) => cards().flatMap((c) => findAll(c, (v) => v.tag === tag));
  return { room, data, cards, inCard, text: () => textOf(room.tree()), changed: () => heard.forEach((l) => l()) };
}
