// Calling by name on the new screens, on a real server, with exactly what the computer and the phone send: a colleague gets their notice, and an agent or your own Assistant answers,
// in a channel, a project's chat and a chat with several people.
// The person's own Assistant answers also where it was not added; in a channel it joins only the thread under the message.
import test from "node:test";
import assert from "node:assert/strict";
import { api, connectClaude } from "./member-key-kit.ts";
import { world } from "./guest-channel-kit.ts";
import { ownAgent } from "../fixtures/own-agent.ts";
import { hostLog, waitFor } from "./memory-live-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps as roomMaps } from "../ui/src/v2/room/live.ts";
import { ownAssistant } from "../ui/src/v2/room/called.ts";
import { maps as phoneMaps } from "../ui/src/v2/phone/live.ts";
import { sessionOf } from "../apps/app/src/v2/session.ts";
import { directoryOf } from "../apps/app/src/shell/session/private-agents.ts";

type Msg = { author?: { id?: string; kind?: string }; body?: string; mentions?: { id: string }[] };

test("a colleague, an agent and your own Assistant are reached when typed with @", async () => {
  const w = await world();
  try {
    const call = async (cap: string, input: unknown): Promise<unknown> => {
      const r = await api(w.d, w.d.token, cap, input as Record<string, unknown>);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r)}`);
      return r.data;
    };
    // Maya writes: a member who joined, with their own Assistant; the colleague Maya calls is the owner
    const callMaya = async (cap: string, input: unknown): Promise<unknown> => {
      const r = await api(w.d, w.maya.token, cap, input as Record<string, unknown>);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r)}`);
      return r.data;
    };
    const me = w.maya.personId;
    // the member's own sign-in pays for the answers; the model itself is the stand-in
    await connectClaude(w.d, w.maya.token, "Claude of the member");
    // Maya makes their own Assistant, as the first start does
    await ownAgent(callMaya);
    const mine = await waitFor(
      async () => {
        await w.d.hooks?.pump?.();
        return ((await callMaya("agents.list", { section: "personal", limit: 100 })) as { agents: { agentId: string; kind?: string; name: string }[] }).agents.find((a) => a.kind === "assistant") ?? null;
      },
      30_000,
      () => hostLog(w.d),
    );
    const listed = ((await callMaya("access.principals.list", {})) as { principals: Parameters<typeof directoryOf>[0] }).principals;
    const dm = ((await callMaya("chat.start", { kind: "chat", agentIds: [], personId: "usr_olivia", idempotencyKey: "dm" })) as { thread: { threadId: string } }).thread;
    const usable = ((await callMaya("agents.list", { limit: 100 })) as { agents: { agentId: string }[] }).agents.map((a) => a.agentId);
    const directory = directoryOf(listed, { id: mine.agentId, name: "Assistant" }, me, new Set([...usable, mine.agentId]));
    const myName = directory.find((p) => p.id === me)!.name;
    // the session as the 2.0 screens get it: what that step drops, they never see
    const session = sessionOf({ me: { id: me, name: myName }, space: { id: "s", kind: "team", name: "s" }, principals: { getSnapshot: () => ({ status: "ready", data: directory }), subscribe: () => () => {} } } as unknown as Parameters<typeof sessionOf>[0], () => []);
    const client = { call: callMaya, session };
    const computer = createLiveProvider(client, roomMaps, createTestClock());
    const phone = createLiveProvider(client, phoneMaps, createTestClock());

    // Dex is in the channel; the member's Assistant is in no channel or project chat, and still answers when its person calls it
    const channel = (await w.o("channels.create", { name: "team", visibility: "public", memberIds: [w.maya.personId], agentIds: [w.agent], idempotencyKey: "c" })).channel;
    const { projectId } = await w.o("projects.create", { type: "project", title: "Plan", idempotencyKey: "p" });
    await w.o("projects.members.set", { projectId, principal: w.maya.personId, role: "member", idempotencyKey: "m" });
    const project = (await w.o("projects.get", { projectId })).project;
    const projectChat = (await w.o("channels.get", { channelId: project.channelId })).channel.mainThreadId as string;

    await w.o("threads.add_agent", { threadId: projectChat, agentId: w.agent });
    const colleague = directory.find((p) => p.id === "usr_olivia")!.name.split(" ")[0];
    const rooms = [["channel", channel.mainThreadId as string], ["project chat", projectChat], ["chat with several people", dm.threadId as string]] as const;
    let n = 0;
    for (const [where, threadId] of rooms) {
      for (const screen of ["computer", "phone"] as const) {
        const text = `@${colleague} and @Dex and @Assistant, look ${++n}`;
        if (screen === "computer") await computer.act("room.send", { thread: threadId, text, key: `k${n}` });
        else await phone.act("phone.say", { thread: `c:${threadId}`, text, key: `k${n}` });
        const all = async (): Promise<Msg[]> => ((await callMaya("chat.messages.list", { threadId, limit: 80 })) as { messages: Msg[] }).messages;
        const sent = (await all()).find((m) => m.body === text)!;
        assert.deepEqual((sent.mentions ?? []).map((m) => m.id), ["usr_olivia", w.agent, mine.agentId], `${where}, ${screen}: who was called `);
      }
    }
    const heard = await waitFor(
      async () => {
        await w.d.hooks?.pump?.();
        const items = JSON.stringify((await api(w.d, w.d.token, "notifications.list", {})).data);
        return rooms.every(([, id]) => items.includes(id)) ? items : null;
      },
      30_000,
      () => hostLog(w.d),
    );
    assert.ok(heard, "the colleague has a notice for each chat");
    for (const [where, threadId] of rooms) {
      // an agent answers in a thread under the message that called it
      await waitFor(
        async () => {
          await w.d.hooks?.pump?.();
          const under = ((await callMaya("threads.list", { kind: ["thread"], limit: 100 })) as { threads: unknown[] }).threads as { threadId: string; parentThreadId?: string }[];
          const spoke = new Set<string>();
          for (const id of [threadId, ...under.filter((t) => t.parentThreadId === threadId).map((t) => t.threadId)])
            for (const m of ((await callMaya("chat.messages.list", { threadId: id, limit: 80 })) as { messages: Msg[] }).messages) if (m.author?.kind === "agent" && m.body) spoke.add(m.author.id!);
          return spoke.has(w.agent) && spoke.has(mine.agentId) ? true : null;
        },
        40_000,
        () => `${where}: an agent did not answer\n` + hostLog(w.d),
      );
    }
    assert.equal(ownAssistant(client), mine.agentId, "the screens know which agent is yours, by the name the shell gives it");
    // nobody but people: the writer's own Assistant still answers, in a new channel and a new project's chat
    const quiet = (await w.o("channels.create", { name: "people", visibility: "public", memberIds: [w.maya.personId], agentIds: [], idempotencyKey: "c2" })).channel;
    const bare = await w.o("projects.create", { type: "project", title: "Bare", idempotencyKey: "p2" });
    await w.o("projects.members.set", { projectId: bare.projectId, principal: w.maya.personId, role: "member", idempotencyKey: "m2" });
    const bareChat = (await w.o("channels.get", { channelId: (await w.o("projects.get", { projectId: bare.projectId })).project.channelId })).channel.mainThreadId as string;
    for (const [where, threadId] of [["channel with only people", quiet.mainThreadId as string], ["project chat with only people", bareChat]] as const) {
      await computer.act("room.send", { thread: threadId, text: "@Assistant, are you there?", key: `q${++n}` });
      await waitFor(
        async () => {
          await w.d.hooks?.pump?.();
          const under = ((await callMaya("threads.list", { kind: ["thread"], limit: 100 })) as { threads: unknown[] }).threads as { threadId: string; parentThreadId?: string }[];
          for (const id of [threadId, ...under.filter((t) => t.parentThreadId === threadId).map((t) => t.threadId)])
            for (const m of ((await callMaya("chat.messages.list", { threadId: id, limit: 80 })) as { messages: Msg[] }).messages) if (m.author?.kind === "agent" && m.body) return m.author.id === mine.agentId ? true : null;
          return null;
        },
        40_000,
        () => `${where}: the Assistant did not answer\n` + hostLog(w.d),
      );
    }
    // it came into the threads under those messages only, and has no place in the channel (a project chat answers in itself, so it listens there)
    for (const [where, threadId] of rooms.slice(0, 1)) {
      const there = ((await callMaya("threads.get", { threadId })) as { thread: { agents: { agentId: string }[] } }).thread.agents.map((x) => x.agentId);
      assert.ok(!there.includes(mine.agentId), `${where}: the Assistant was added to the chat itself: ${there.join()}`);
    }
  } finally {
    await w.stop();
  }
});
