// A helper of a goal can not have the goal's agent let somebody into the goal's chat (goal-guard.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { as, join } from "./support/people.ts";
import { ANSWER, bodies, key, qs, world, type Call } from "./carried-words-kit.ts";
import { pumped } from "./support/model-space.ts";

type Made = { projectId: string; recordId: string; goal: { threadId: string } };
type Reply = { status: number; data: Made };
test("a helper asks the goal's agent to add somebody to its chat: refused, and that person reads nothing", { timeout: 300_000 }, () =>
  world(async (w) => {
    const { d, owner, noah, agent } = w;
    const call = async (token: string, cap: string, input: object): Promise<Made> => {
      const r = (await as(d, token)(cap as never, { ...input, ...key() } as never)) as unknown as Reply;
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r)}`);
      return r.data;
    };
    const { projectId, recordId } = await call(owner.token, "projects.create", { type: "project", title: "Shared site" });
    await d.hooks?.pump?.();
    await call(owner.token, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "space" });
    await call(owner.token, "projects.members.set", { projectId, principal: noah.id, role: "member" });
    const { goal } = await call(owner.token, "goals.create", { title: "Win the lab", projectId, deadline: Date.now() + 4 * 86_400_000, leadAgentId: agent, helpers: [{ kind: "person", id: noah.id }], finish: { kind: "checklist", line: "Sent", items: [{ id: "a", text: "Mail sent" }] } });
    const mia = (await join(d, as(d, owner.token), "Member", "mia", "Mia")) as { id: string; token: string };
    const mayRead = async (): Promise<number> => ((await as(d, mia.token)("chat.messages.list" as never, { threadId: goal.threadId } as never)) as unknown as Reply).status;
    assert.notEqual(await mayRead(), 200, "Mia is not in the chat yet");
    await call(owner.token, "threads.set_mode", { threadId: goal.threadId, mode: "ask" });
    const add: Call = ["threads_members_add", { threadId: goal.threadId, personId: mia.id, ...key() }];
    w.orders.set("901", [add]);
    const before = (await bodies(w, owner.token, goal.threadId)).length;
    await call(noah.token, "chat.post", { threadId: goal.threadId, body: "Order 901 please", mentions: [{ kind: "agent", id: agent }] });
    const said = await pumped(d, "the agent's answer, or a question", async () => (await bodies(w, owner.token, goal.threadId)).slice(before).find((b) => ANSWER.test(b)) ?? ((await qs(w, noah.token)).length > 0 ? "asked Noah for a yes" : null));
    assert.match(String(said), /Only somebody who can change this project/);
    assert.equal((await qs(w, noah.token)).length, 0, "Noah is not asked");
    assert.notEqual(await mayRead(), 200);
  }));

test("a helper asks the goal's agent to delete the owner's file or to change how much it does alone: neither happens", { timeout: 300_000 }, () =>
  world(async (w) => {
    const { d, owner, noah, agent } = w;
    type Got = { projectId: string; recordId: string; goal: { threadId: string; folderId: string }; file: { fileId: string }; thread: { mode: string } };
    const get = async (token: string, cap: string, input: object): Promise<{ status: number; data: Got }> => (await as(d, token)(cap as never, input as never)) as unknown as { status: number; data: Got };
    const call = async (token: string, cap: string, input: object): Promise<Got> => {
      const r = await get(token, cap, { ...input, ...key() });
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r)}`);
      return r.data;
    };
    const { projectId, recordId } = await call(owner.token, "projects.create", { type: "project", title: "Shared site" });
    await d.hooks?.pump?.();
    await call(owner.token, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "space" });
    await call(owner.token, "projects.members.set", { projectId, principal: noah.id, role: "member" });
    const { goal } = await call(owner.token, "goals.create", { title: "Win the lab", projectId, deadline: Date.now() + 4 * 86_400_000, leadAgentId: agent, helpers: [{ kind: "person", id: noah.id }], finish: { kind: "checklist", line: "Sent", items: [{ id: "a", text: "Mail sent" }] } });
    const fileId = (await call(owner.token, "files.create", { folderId: goal.folderId, name: "plan.md", content: { text: "the plan" } })).file.fileId;
    const state = async (): Promise<unknown> => ({
      file: (await get(owner.token, "files.get", { fileId })).status,
      chat: (await get(owner.token, "threads.get", { threadId: goal.threadId })).data.thread.mode,
    });
    let order = 910;
    for (const mode of ["ask", "auto"]) {
      await call(owner.token, "threads.set_mode", { threadId: goal.threadId, mode });
      const before = await state();
      const asks: Call[] = [["files_delete", { fileId, ...key() }], ["threads_set_mode", { threadId: goal.threadId, mode: mode === "ask" ? "auto" : "ask", ...key() }]];
      for (const ask of asks) {
        order++;
        w.orders.set(String(order), [ask]);
        const seen = (await bodies(w, owner.token, goal.threadId)).length;
        await call(noah.token, "chat.post", { threadId: goal.threadId, body: `Order ${order} please`, mentions: [{ kind: "agent", id: agent }] });
        const said = await pumped(d, "the agent's answer, or a question", async () => (await bodies(w, owner.token, goal.threadId)).slice(seen).find((b) => ANSWER.test(b)) ?? ((await qs(w, noah.token)).length > 0 ? "asked Noah for a yes" : null));
        assert.match(String(said), /Only somebody who can change this project/, `${mode} ${ask[0]}`);
        assert.equal((await qs(w, noah.token)).length, 0, `${mode} ${ask[0]}: Noah is not asked`);
        assert.deepEqual(await state(), before, `${mode} ${ask[0]}`);
      }
    }
  }));
