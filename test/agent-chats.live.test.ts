// An outside agent deletes, restores and leaves a chat for the person it works for, on a started server: the delete and the leave wait for that person's yes, the restore does not (ticket 720).
import assert from "node:assert/strict";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
process.env["VYRE_DEV_LICENSE"] = "1";

withOutsideSpace(
  "an agent asks to delete or leave a chat: nothing happens before the person's yes",
  async (s, owner, mcp) => {
    let n = 0;
    const key = (): string => `ac-${++n}`;
    const data = async (cap: string, input: Json): Promise<Json> => {
      const r = await s.call(cap, owner, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.body)}`);
      return (r.body as Json).data;
    };
    const c = new Client(mcp, {}, "Claude Code");
    await signIn(s, c, owner);
    await c.rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "claude-code", version: "2.1" },
    });
    const use = async (name: string, a: Json): Promise<Json> =>
      (await c.tool("use_tool", { name, arguments: a })).json.result;
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 4; i++) await s.d.hooks?.pump?.();
    };
    const mine = async (): Promise<string> => JSON.stringify(await data("chat.recent", {}));
    const start = async (more: Json): Promise<string> => {
      const t = (await data("chat.start", { kind: "chat", agentIds: [], idempotencyKey: key(), ...more })).thread
        .threadId as string;
      await data("chat.post", { threadId: t, body: "hello", idempotencyKey: key() });
      return t;
    };
    const approve = async (cap: string): Promise<void> => {
      await settle();
      const holds = (await data("gate.holds.list", { states: ["held"] })).holds;
      assert.deepEqual(
        holds.map((h: Json) => h.capName),
        [cap],
      );
      await data("tasks.act", { taskId: holds[0].taskId, action: "approve" });
      await settle();
    };

    const agents = (await data("agents.list", {})).agents;
    const solo = await start({ agentIds: [agents[0].agentId ?? agents[0].id] });
    const asked = await use("threads_delete", { threadId: solo });
    assert.equal(asked.isError, true, `not done yet: ${JSON.stringify(asked)}`);
    assert.ok((await mine()).includes(solo), "still there before the yes");
    await approve("threads.delete");
    assert.ok(!(await mine()).includes(solo), "deleted after the yes");

    const back = await use("threads_restore", { threadId: solo });
    assert.notEqual(back.isError, true, JSON.stringify(back));
    assert.ok((await mine()).includes(solo), "restore runs without a card");
    assert.deepEqual((await data("gate.holds.list", { states: ["held"] })).holds, []);

    const dm = await start({ personId: "usr_adam" });
    await use("threads_leave", { threadId: dm });
    assert.ok((await mine()).includes(dm), "still a member before the yes");
    await approve("threads.leave");
    assert.ok(!(await mine()).includes(dm), "left after the yes");
  },
  ["members"],
);
