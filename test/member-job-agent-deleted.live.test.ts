// A member gives a job to an agent of the company owner, and the agent hands it in with words from a file only the member can open. The owner then deletes the agent that did it, or the one that reviews it:
// the place goes to the member, and the owner still opens neither the task nor its chat. A real server; the model is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { API_KEY, boot, connect, hostLog, makeAgent, scriptedModel, seededDir, stop, waitFor } from "./support/eco-live.ts";
import { as, join } from "./support/people.ts";
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const SECRET = "ZEBRA77";
for (const who of ["worker", "reviewer"] as const)
  test(`the owner deletes the ${who} of a member's job and still can not read it`, { timeout: 110_000 }, async () => {
    let done = "";
    let submitted: Any;
    let before: (task: string) => Promise<void> = async () => {};
    const model = scriptedModel(async function* (input: Any, run: Any) {
      const all = JSON.stringify(input);
      const task = (all.match(/tsk_[a-z0-9]{6,}/g) ?? [])[0];
      if (!/SELFSAVE/.test(all) || !task || done) {
        yield { type: "text", text: "ok" };
        return;
      }
      yield* run("tool_search", { query: "files_create" });
      yield* run("files_create", { name: "limit.md", content: { text: `Limit ${SECRET}` } });
      await before(task);
      yield* run("tool_search", { query: "task_submit" });
      submitted = yield* run("task_submit", { taskId: task, summary: `The limit is ${SECRET}.` });
      done = task;
      yield { type: "text", text: "Handed in." };
    } as Any);
    const d: Any = await boot(seededDir(), model);
    try {
      await connect(d);
      const [agent, zed] = [await makeAgent(d, "Ops"), await makeAgent(d, "Zed")];
      const mia: Any = await join(d, as(d, d.token), "Member", "mia", "Mia");
      const [O, M] = [as(d, d.token), as(d, mia.token)];
      const ok = async (f: Any, cap: string, i: Any = {}): Promise<Any> => {
        const r = await f(cap, i);
        assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`);
        return r.data;
      };
      const folderId = (await ok(O, "vault.folders.create", { name: "AI accounts", scope: "shared" })).folder.id;
      const team = (await ok(O, "providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: `${API_KEY}D`, name: "Team AI", scope: "shared", folderId })).provider;
      for (const agentId of [agent, zed]) await ok(O, "agents.update", { agentId, patch: { accountPolicy: "key", accountKey: team.handle, captureMode: "off" } });
      const reviewer = who === "worker" ? { kind: "person", id: mia.id } : { kind: "agent", id: zed };
      before = async (taskId) => void (await ok(M, "tasks.assign", { taskId, slot: "reviewer", to: reviewer }));
      const nodes = [{ id: "one", key: "ai", input: { agentId: agent, mode: "task", prompt: "SELFSAVE" } }];
      const automationId = (await ok(M, "automations.create", { name: "Mia job", definition: { triggers: [{ key: "manual" }], nodes } })).automation.id;
      await ok(M, "automations.set_enabled", { automationId, enabled: true });
      await ok(M, "automations.run", { automationId });
      await waitFor(async () => { await d.hooks?.pump?.(); return done || null; }, 40_000, () => hostLog(d));
      assert.match(JSON.stringify(submitted), /in_review/);

      const task = async (): Promise<Any> => (await ok(M, "tasks.get", { taskId: done })).task;
      const { threadId } = await task();
      const shut = async (when: string): Promise<void> => {
        for (const [cap, i] of [["tasks.get", { taskId: done }], ["tasks.history", { taskId: done }], ["chat.messages.list", { threadId }], ["tasks.my_work", {}], ["search.query", { q: "limit" }]] as const) {
          const r = await O(cap, i);
          assert.doesNotMatch(JSON.stringify(r.data), new RegExp(SECRET), `${cap} ${when}`);
          if ("taskId" in i || "threadId" in i) assert.equal(r.status, 404, `${cap} ${when}`);
        }
      };
      assert.match(JSON.stringify(await task()), new RegExp(SECRET), "the member reads it");
      await shut("before");
      const [gone, slot] = who === "worker" ? [agent, "assigned"] : [zed, "reviewer"];
      await ok(O, "agents.delete", { agentId: gone });
      await waitFor(async () => { await d.hooks?.pump?.(); return (await task())[slot]?.id !== gone || null; }, 20_000, () => hostLog(d));
      assert.deepEqual((await task())[slot], { kind: "person", id: mia.id });
      await shut("after");
    } finally {
      await stop(d);
    }
  });
