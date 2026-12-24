// A project main chat opened by its address is called after the project, on a computer and on a phone. It once read "Thread" and "Chat", as the list of chats a screen reads leaves it out.
import test from "node:test";
import assert from "node:assert/strict";
import { ok, world } from "./vault-turn-asker-kit.ts";
import { api } from "./member-key-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps as roomMaps } from "../ui/src/v2/room/live.ts";
import { maps as phoneMaps } from "../ui/src/v2/phone/live.ts";

test("a project main chat opened by its address carries the project name", async () => {
  const w = await world();
  const d = w.d;
  try {
    const projectId = String((await ok(d, "projects.create", { title: "Website", type: "project" })).projectId);
    const channelId = (await ok(d, "projects.get", { projectId })).project.channelId;
    const id = String((await ok(d, "channels.get", { channelId })).channel.mainThreadId);
    const send = async (cap: string, input: unknown): Promise<unknown> => {
      const r = await api(d, d.token, cap, input);
      if (r.status !== 200) throw new Error(cap + " " + r.status);
      return r.data;
    };
    const computer = createLiveProvider({ call: send }, roomMaps, createTestClock());
    const phone = createLiveProvider({ call: send }, phoneMaps, createTestClock());
    const rows = (await computer.get("room.threads", { project: "c:" + id })) as { id: string; name: string; people?: string[] }[];
    assert.deepEqual(rows.map((r) => [r.id, r.name]), [[id, "Website"]]);
    // a chat of many is not read as a chat with one colleague
    assert.equal(rows[0]?.people, undefined);
    const small = (await phone.get("phone.threads", { id: "c:" + id })) as { threads: { id: string; n: string }[] };
    assert.deepEqual(small.threads.map((r) => [r.id, r.n]), [[id, "Website"]]);
    assert.deepEqual(await computer.get("room.threads", { project: "c:thr_00000000000000000000000000000000" }), [], "a chat that is not there is no row");
  } finally {
    await w.stop();
  }
});
