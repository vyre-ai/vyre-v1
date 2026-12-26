// "@Ledger, what does the paper cost?" in a project's chat, and Ledger is not in the project. What the screens send goes to a real server: naming it adds nobody, Add puts it on the project and asks it to answer.
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "./member-key-kit.ts";
import { world } from "./guest-channel-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { addAbsent, findAbsent } from "../ui/src/v2/room/absent.ts";
import { maps as roomMaps } from "../ui/src/v2/room/live.ts";
import { maps as phoneMaps } from "../ui/src/v2/phone/live.ts";

type W = Awaited<ReturnType<typeof world>>;

async function scene(w: W, key: string) {
  const { projectId } = await w.o("projects.create", { type: "project", title: "Print shop", idempotencyKey: key });
  await w.o("projects.members.set", { projectId, principal: w.maya.personId, role: "member", idempotencyKey: `${key}-maya` });
  const { channelId } = (await w.o("projects.get", { projectId })).project;
  const threadId = (await w.o("channels.get", { channelId })).channel.mainThreadId as string;
  const { agentId: agent, ownerId: owner } = (await w.o("agents.create", { name: `Ledger ${key}`, role: "You keep books." })).agent as { agentId: string; ownerId: string };
  await w.o("access.share", { resource: { type: "agent", id: agent }, subject: { kind: "person", id: w.maya.personId }, level: "use" });
  const members = async (): Promise<string[]> => (await w.o("projects.members.list", { projectId })).members.map((m: { principal: string; role: string }) => `${m.principal} ${m.role}`);
  return { projectId, channelId, threadId, agent, owner, members };
}
const as = (w: W, token: string, m: typeof roomMaps) =>
  createLiveProvider(
    {
      call: async (cap: string, input: unknown): Promise<unknown> => {
        const r = await api(w.d, token, cap, input as Record<string, unknown>);
        if (r.status !== 200) throw new Error(`${cap}: ${JSON.stringify(r)}`);
        return r.data;
      },
    },
    m,
    createTestClock(),
  );
const named = async (w: W, token: string, s: { threadId: string; agent: string }) => {
  const r = await api(w.d, token, "chat.post", { threadId: s.threadId, body: "@Ledger what does the paper cost?", mentions: [{ kind: "agent", id: s.agent }], idempotencyKey: `named-${s.agent}` });
  assert.equal(r.status, 200, JSON.stringify(r));
  return ((r.data as { message: { messageId: string } }).message).messageId;
};

test("naming an agent in a project's chat adds nobody; Add puts it on the project and asks it to answer that message", async () => {
  const w = await world();
  try {
    for (const [where, m] of [["computer", roomMaps], ["phone", phoneMaps]] as const) {
      const s = await scene(w, where);
      const me = s.owner;
      const message = await named(w, w.d.token, s);
      assert.ok(!(await s.members()).some((x) => x.startsWith(s.agent)), `${where}: the name alone added the agent`);
      const data = as(w, w.d.token, m);
      const said = [{ k: "m", id: message, by: me, calls: [s.agent] }];
      const found = await findAbsent(data, me, (id) => id === s.agent, s.threadId, said);
      assert.deepEqual([found?.project, found?.mayAdd], [s.projectId, true], where);
      await addAbsent(data, found!, me, () => "Ledger");
      assert.ok((await s.members()).includes(`${s.agent} member`), `${where}: it is not on the project`);
      const list = (await w.o("chat.messages.list", { threadId: s.threadId })).messages as { replyTo?: string; mentions: { id: string }[] }[];
      assert.ok(list.some((x) => x.replyTo === message && x.mentions.some((y) => y.id === s.agent)), `${where}: it was not asked to answer`);
      assert.equal(await findAbsent(data, me, (id) => id === s.agent, s.threadId, said), null, `${where}: the line stays`);
    }
  } finally {
    await w.stop();
  }
});

test("a member who may not change the project's people gets no Add, and can not put the agent on the project another way", async () => {
  const w = await world();
  try {
    const s = await scene(w, "round");
    const message = await named(w, w.maya.token, s);
    const data = as(w, w.maya.token, roomMaps);
    const found = await findAbsent(data, w.maya.personId, (id) => id === s.agent, s.threadId, [{ k: "m", id: message, by: w.maya.personId, calls: [s.agent] }]);
    assert.deepEqual([found?.project, found?.mayAdd], [s.projectId, false]);
    for (const [cap, input] of [
      ["projects.members.set", { projectId: s.projectId, principal: s.agent, role: "member", idempotencyKey: "r1" }],
      ["channels.agents.add", { channelId: s.channelId, agentId: s.agent }],
    ] as const)
      assert.notEqual((await api(w.d, w.maya.token, cap, input)).status, 200, `${cap} let a member bring an agent in`);
    // Older than this line, and guard decides on it: whoever writes in a chat may bring an agent into that chat. It must never put the agent on the project.
    await api(w.d, w.maya.token, "threads.add_agent", { threadId: s.threadId, agentId: s.agent, mode: "listen", idempotencyKey: "r3" });
    assert.ok(!(await s.members()).some((x) => x.startsWith(s.agent)), "the agent got onto the project");
  } finally {
    await w.stop();
  }
});
