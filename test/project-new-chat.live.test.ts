// "New chat" in a project makes a chat of that project, on a computer and on a phone. What the screens send goes to a real server, because a field an action does not know is dropped without a word.
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "./member-key-kit.ts";
import { world } from "./guest-channel-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps as roomMaps } from "../ui/src/v2/room/live.ts";
import { maps as phoneMaps } from "../ui/src/v2/phone/live.ts";

test("a new chat in a project belongs to the project, and the people in the project can open it", async () => {
  const w = await world();
  try {
    const { projectId } = await w.o("projects.create", { type: "project", title: "Plan", idempotencyKey: "a" });
    await w.o("projects.members.set", { projectId, principal: w.maya.personId, role: "member", idempotencyKey: "m" });
    const call = async (cap: string, input: unknown): Promise<unknown> => {
      const r = await api(w.d, w.d.token, cap, input as Record<string, unknown>);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r)}`);
      return r.data;
    };
    const press = { project: projectId, lead: w.agent, real: true };
    const computer = (await createLiveProvider({ call }, roomMaps, createTestClock()).act("room.thread.new", press)) as { thread: string };
    const phone = (await createLiveProvider({ call }, phoneMaps, createTestClock()).act("phone.newThread", press)) as { id: string };
    const listed = JSON.stringify((await api(w.d, w.maya.token, "threads.list_with_state", { projectId, state: "all" })).data);
    for (const [where, threadId] of [["computer", computer.thread], ["phone", phone.id]] as const) {
      assert.equal((await w.o("threads.get", { threadId })).thread.projectId, projectId, `${where}: the chat is not in the project`);
      assert.equal((await api(w.d, w.maya.token, "threads.get", { threadId })).status, 200, `${where}: a member of the project cannot open it`);
      assert.ok(listed.includes(threadId), `${where}: a member does not see it in the project`);
    }

    // a project page that is not a project on record (a goal page) names its chats by what they are about: those two fields must arrive too
    const goal = { project: "goal_1", lead: w.agent };
    const about = (await createLiveProvider({ call }, roomMaps, createTestClock()).act("room.thread.new", goal)) as { thread: string };
    const t = (await w.o("threads.get", { threadId: about.thread })).thread;
    assert.deepEqual([t.scopeType, t.scopeId], ["project", "goal_1"], "what the chat is about was lost");
  } finally {
    await w.stop();
  }
});
