// A chat that is just you and a colleague says their name in the message box, on a computer and on a phone, for both of the two. The chat is made on a real server.
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "./member-key-kit.ts";
import { world } from "./guest-channel-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps as roomMaps } from "../ui/src/v2/room/live.ts";
import { maps as phoneMaps } from "../ui/src/v2/phone/live.ts";
import { plainComposer } from "../ui/src/v2/room/project-data.ts";
import { placeholderFor } from "../ui/src/v2/room/view.ts";
import type { RoomState } from "../ui/src/v2/room/view.ts";
import { viewThread } from "../ui/src/v2/phone/threads.ts";
import type { Thread } from "../ui/src/v2/room/queries.ts";

test("in a chat with a colleague the message box says the colleague\x27s name, to each of the two", async () => {
  const w = await world();
  try {
    const made = await w.o("chat.start", { kind: "chat", agentIds: [], personId: w.maya.personId, idempotencyKey: "dm" });
    const id = made.thread.threadId as string;
    await w.o("chat.post", { threadId: id, body: "Are you free?" });
    const owner = (made.thread.members as { id: string }[]).map((m) => m.id).find((m) => m !== w.maya.personId)!;
    const names = { [owner]: "Anna Lee", [w.maya.personId]: "Ben Ray", [w.agent]: "Assistant" };
    for (const [me, token, other] of [[owner, w.d.token, "Ben"], [w.maya.personId, w.maya.token, "Anna"]] as const) {
      const call = async (cap: string, input: unknown): Promise<unknown> => {
        const r = await api(w.d, token, cap, input as Record<string, unknown>);
        assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r)}`);
        return r.data;
      };
      const threads = (await createLiveProvider({ call }, roomMaps, createTestClock()).get("room.threads", { project: `c:${id}` })) as Thread[];
      const people = new Map(Object.entries(names).map(([k, name]) => [k, { id: k, name, agent: k === w.agent }]));
      const state = { threads, people, me, project: null } as unknown as RoomState;
      state.composer = plainComposer(state, null, `c:${id}`);
      assert.equal(placeholderFor(state), `Message ${other}`, `computer, ${other}`);

      const rows = (await createLiveProvider({ call }, phoneMaps, createTestClock()).get("phone.threads", { id: `c:${id}` })) as { threads: { id: string; who: string[]; people?: string[] }[] };
      const row = rows.threads.find((t) => t.id === id)!;
      const html = viewThread({ project: { id: "c", n: "" }, thread: { ...row, n: "Chat", line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: [] }, {}, "", { me, names });
      assert.ok(html.includes(`placeholder="Message ${other}"`), `phone, ${other}`);
    }
  } finally {
    await w.stop();
  }
});
