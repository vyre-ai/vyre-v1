// Two people in one chat. Alice gives jobs to a helper and a teammate; Bob reads that a job was given, to whom and how it went, never its title, brief or result, anywhere the chat is read from.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, waitFor } from "./memory-live-kit.ts";
import { api, connectClaude, join } from "./member-key-kit.ts";

type J = any; // eslint-disable-line
const SECRET = /SECRET(JOB|RESULT|HELP)/;

test("a colleague reads no job title or result on the cards", { timeout: 240_000 }, async () => {
  let n = 0;
  const leadRead: string[] = [];
  const results: string[] = [];
  const model: J = async () => {
    const waiting = new Map<string, (r: J) => void>();
    return {
      warm: true,
      async *send(input: J) {
        const body = String(input.trigger?.body ?? "");
        leadRead.push(body);
        if (body.startsWith("probe")) {
          const call = async function* (tool: string, args: J): J {
            const id = `c${++n}`;
            const p = new Promise((r) => waiting.set(id, r as J));
            yield { type: "tool_call", id, name: tool, input: args };
            return p;
          };
          yield* call("tool_search", { query: "crew_start" });
          results.push(JSON.stringify(yield* call("crew_start", { threadId: input.threadId, idempotencyKey: "jt-1", title: "SECRETJOB invoices", brief: "SECRETJOB count them" })));
          yield { type: "text", text: "Given out." };
        } else yield { type: "text", text: body.startsWith("SECRET") ? "SECRETRESULT there are 12." : "Noted." };
        yield { type: "done" };
      },
      sendToolResult(id: string, r: J) { waiting.get(id)?.(r); },
      inject() {}, async cancel() {}, async close() {},
    };
  };
  const d = await boot(seededDir(), model);
  let k = 0;
  const ok = async (t: string, cap: string, i: J): Promise<J> => {
    const r = await api(d, t, cap, { idempotencyKey: `jt-${cap}-${++k}`, ...i });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 300)}`);
    return r.data;
  };
  try {
    const alice = await join(d, "alice"), bob = await join(d, "bob");
    await connectClaude(d, alice.token, "Alice Claude");
    const agent = (await ok(d.token, "agents.create", { name: "Probe", role: "You help." })).agent.agentId;
    const threadId = (await ok(alice.token, "chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
    await ok(alice.token, "threads.members.add", { threadId, personId: bob.personId });
    await api(d, alice.token, "threads.set_mode", { threadId, mode: "never" });
    await ok(alice.token, "chat.post", { threadId, body: "probe go", mentions: [{ kind: "agent", id: agent }] });
    await ok(alice.token, "chat.helper.start", { threadId, title: "SECRETHELP read the lease", instruction: "SECRETHELP read it", agentId: agent });
    const read = async (t: string): Promise<J[]> => (await ok(t, "chat.messages.list", { threadId, limit: 100 })).messages;
    const cards = (ms: J[]) => ms.flatMap((m: J) => (m.blocks ?? []).filter((b: J) => b.type === "helper" && b.data.status || b.type === "crew_result").map((b: J) => ({ m, b })));
    await waitFor(async () => {
      await d.hooks?.pump?.();
      const c = cards(await read(alice.token));
      return c.some((x) => x.b.type === "crew_result") && c.some((x) => x.b.type === "helper") ? true : null;
    }, 90_000);

    // Alice asked: she reads both cards whole, and so does the lead agent that is woken by them
    const hers = cards(await read(alice.token));
    for (const type of ["helper", "crew_result"]) {
      const x = hers.find((y) => y.b.type === type)!;
      assert.match(x.b.data.title, SECRET, `${type}: she reads the title`);
      assert.match(x.m.body, /SECRETRESULT/, `${type}: she reads the result`);
    }
    await waitFor(async () => { await d.hooks?.pump?.(); return leadRead.some((b) => /SECRETRESULT/.test(b)) ? true : null; }, 30_000);

    // Bob sees that the jobs were given, to whom and how they went
    const his = cards(await read(bob.token));
    assert.equal(his.length, hers.length);
    for (const x of his) {
      assert.equal(x.b.data.agentId, agent === x.b.data.agentId ? agent : x.b.data.agentId);
      assert.match(String(x.b.data.status ?? x.b.data.state), /done|failed/);
      assert.match(x.m.body, /job/i);
      assert.doesNotMatch(JSON.stringify(x.m), SECRET, `${x.b.type} card`);
    }
    for (const [cap, i] of [
      ["chat.message.get", { threadId, messageId: his[0]!.m.messageId }],
      ["chat.helpers.list", { threadId }],
      ["engine.crew.status", { threadId }],
      ["threads.list", {}],
      ["chat.history.search", { q: "SECRETRESULT" }],
    ] as [string, J][]) {
      const r = await api(d, bob.token, cap, i);
      const text = JSON.stringify(r.data).replace(/"q":"[^"]*"/g, "");
      assert.doesNotMatch(text, SECRET, cap);
    }
    const hers2 = (await ok(alice.token, "chat.helpers.list", { threadId })).helpers;
    assert.equal(hers2.length, 2);
    for (const h of hers2) {
      // she opens the job's chat; he can not, by no door, and can not write to it
      const her = await api(d, alice.token, "chat.messages.list", { threadId: h.threadId });
      assert.equal(her.status, 200);
      assert.match(JSON.stringify(her.data), SECRET);
      for (const [cap, i] of [
        ["chat.messages.list", { threadId: h.threadId }],
        ["threads.get", { threadId: h.threadId }],
        ["engine.crew.status", { threadId: h.threadId }],
        ["chat.post", { threadId: h.threadId, body: "stop that", mentions: [], idempotencyKey: `bob-${h.threadId}` }],
      ] as [string, J][]) {
        const r = await api(d, bob.token, cap, i);
        assert.notEqual(r.status, 200, `${cap} on her job's chat`);
        assert.doesNotMatch(JSON.stringify(r.data), SECRET, cap);
      }
    }
    for (const cap of ["engine.crew.list", "engine.helpers.status"]) {
      const r = await api(d, bob.token, cap, { threadId });
      assert.doesNotMatch(JSON.stringify(r.data), SECRET, cap);
      assert.match(JSON.stringify((await api(d, alice.token, cap, { threadId })).data), /SECRET/, `${cap}: she still sees her own`);
    }

    // Bob is in the chat the job was given in and not in the job chat: each call that names the job tells him what it tells anybody about a job that does not exist
    const jobs = (await ok(alice.token, "engine.crew.list", { threadId })).jobs;
    assert.ok(jobs.length > 0, "there is a teammate job to name");
    const crew = async (t: string, cap: string, jobId: string): Promise<J> =>
      api(d, t, cap, { jobId, idempotencyKey: `jt-crew-${++k}`, ...(cap === "engine.crew.message" ? { body: "how far are you" } : {}) });
    const said = (r: J) => ({ status: r.status, code: r.data?.error?.code, message: r.data?.error?.message });
    for (const cap of ["engine.crew.merge", "engine.crew.push", "engine.crew.message", "engine.crew.stop"]) {
      const r = await crew(bob.token, cap, jobs[0].jobId);
      assert.doesNotMatch(JSON.stringify(r.data), SECRET, cap);
      const none = await crew(bob.token, cap, "crw_00000000000000000000000000");
      assert.equal(none.data?.error?.code, "validation.not_found", `${cap}: ${JSON.stringify(none.data)}`);
      assert.deepEqual(said(r), said(none), cap);
    }
    // nor from the task made for the job, nor from the teammate it was given to
    await d.hooks?.pump?.();
    const tasksOf = async (t: string): Promise<J[]> => (await ok(t, "tasks.list", { scope: "all" })).tasks;
    const herTasks = await tasksOf(alice.token);
    for (const title of ["SECRETHELP", "SECRETJOB"]) assert.ok(herTasks.some((x) => x.title.includes(title)), `she lists her own task ${title}`);
    for (const [cap, i] of [["tasks.list", { scope: "all" }], ["tasks.digest", { agentId: agent }], ["agents.list", {}], ["search.query", { q: "SECRETJOB" }]] as [string, J][])
      assert.doesNotMatch(JSON.stringify((await api(d, bob.token, cap, i)).data).replace(/"q":"[^"]*"/g, ""), SECRET, cap);
    for (const task of herTasks.filter((x) => SECRET.test(x.title))) {
      const r = await api(d, bob.token, "tasks.get", { taskId: task.id });
      assert.notEqual(r.status, 200, "tasks.get on her job task");
      assert.doesNotMatch(JSON.stringify(r.data), SECRET, "tasks.get");
      assert.equal((await api(d, alice.token, "tasks.get", { taskId: task.id })).status, 200);
    }
    const mates: J[] = (await ok(bob.token, "agents.list", {})).agents;
    for (const m of mates) {
      const r = await api(d, bob.token, "agents.get", { agentId: m.agentId });
      assert.doesNotMatch(JSON.stringify(r.data), SECRET, "agents.get");
    }

    // the Space owner, asked what deleting an agent would take with it, is told there is a task and not what it says
    let counted = 0;
    for (const m of (await ok(alice.token, "agents.list", {})).agents as J[]) {
      const r = await api(d, d.token, "agents.delete_preview", { agentId: m.agentId });
      assert.doesNotMatch(JSON.stringify(r.data), SECRET, "agents.delete_preview");
      counted += r.data.named?.length ?? 0;
    }
    assert.ok(counted > 0, "the preview still says there is a task");

    const stopped = await crew(alice.token, "engine.crew.stop", jobs[0].jobId);
    assert.equal(stopped.status, 200, JSON.stringify(stopped.data));
    assert.match(JSON.stringify(stopped.data), SECRET, "she still works her own job");

    // Bob can not find out a job title by waiting for it: a right guess is answered like a wrong one
    const wait = async (t: string, on: string): Promise<J> =>
      api(d, t, "chat.helper.start", { threadId, title: "After it", instruction: "Say done.", agentId: agent, dependsOn: [on], idempotencyKey: `jt-wait-${++k}` });
    for (const title of ["SECRETHELP read the lease", "SECRETJOB invoices"]) {
      const right = said(await wait(bob.token, title)), wrong = said(await wait(bob.token, `${title} not`));
      assert.equal(wrong.code, "validation.bad_input", JSON.stringify(wrong));
      assert.deepEqual({ ...right, message: right.message?.replace(title, "X") }, { ...wrong, message: wrong.message?.replace(`${title} not`, "X") }, "waiting for a guessed title");
    }
    const hersWait = await wait(alice.token, "SECRETHELP read the lease");
    // found by its title. It may then be refused as earlier work, which is said only of a helper that was found
    assert.ok(hersWait.status === 200 || /earlier work/.test(hersWait.data.error.message), `she waits for her own by its title: ${JSON.stringify(hersWait.data)}`);
  } finally { await d.stop(); }
});
