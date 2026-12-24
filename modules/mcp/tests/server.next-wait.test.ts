// Waiting for work: an outside program calls agents_next with wait and stays on the line until a job is queued for it, so nobody has to tell it to look. A program that left never takes a job, because a
// taken job is not offered again.
import test from "node:test";
import assert from "node:assert/strict";
import { createMcpServer } from "../../../agent/src/mcp/index.ts";
import type { McpCaller } from "../../../agent/src/mcp/index.ts";
import { fakeInvoke, loadGenerated } from "../../../agent/src/tools/harness.ts";
import type { Invoke } from "../../../host/src/invoke.ts";

const g = loadGenerated();
const program = (n: string): McpCaller => ({
  kind: "outside",
  sessionId: `ses_${n}`,
  space: "spc_1",
  principal: { kind: "agent", id: `agt_${n}` },
  actingFor: "usr_dana",
});

/** The answer, when the call ends by itself. The wait in these tests is ten minutes, so a call that only ends when its time is up fails here. */
async function now<T>(answer: Promise<T>): Promise<T> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    late = setTimeout(() => reject(new Error("the call did not end by itself")), 5000);
  });
  try {
    return await Promise.race([answer, limit]);
  } finally {
    clearTimeout(late);
  }
}

function rig(
  o: {
    jobWaitMs?: number;
    onAsk?: (n: number) => void | Promise<void>;
    onBind?: () => void | Promise<void>;
    keepThread?: () => void;
  } = {},
) {
  const fake = fakeInvoke(g.caps);
  const jobs: string[] = [];
  const gaveBack: string[] = [];
  let back: () => void = () => undefined;
  /** Settles when a job was given back. */
  const returned = new Promise<void>((resolve) => (back = resolve));
  const out = new Set<string>();
  let asks = 0;
  const calls: string[] = [];
  const waiting: string[] = [];
  /** Settles when the program is on the line. */
  let online: () => void = () => undefined;
  const invoke = (async (cap: string, input: unknown, seed: unknown) => {
    if (cap !== "agents.next") return (fake.invoke as (...a: unknown[]) => unknown)(cap, input, seed);
    asks += 1;
    const jobId = jobs.shift();
    await o.onAsk?.(asks);
    const job = jobId
      ? { jobId, kind: "mention", threadId: "thr_job", from: "usr_dana", title: "", text: jobId, queuedAt: 1 }
      : null;
    return { status: "ok", output: { job, waiting: jobs.length } };
  }) as unknown as Invoke;
  const server = createMcpServer({
    catalog: g.catalog,
    defaults: g.defaults,
    invoke,
    open: async (token) => {
      return out.has(token) ? null : program(token);
    },
    bindThread: async () => {
      await o.onBind?.();
      return {};
    },
    ...(o.keepThread ? { keepThread: o.keepThread } : {}),
    giveBack: async (_c, jobId) => {
      gaveBack.push(jobId);
      jobs.unshift(jobId);
      back();
    },
    onCall: (_c, tool, outcome) => void calls.push(`${tool} ${outcome}`),
    onWaiting: (c) => {
      waiting.push(c.principal.id);
      online();
    },
    jobWaitMs: o.jobWaitMs ?? 600_000,
  });
  const post = async (token: string, body: unknown, closed?: Promise<void>) => {
    const r = await server.handle({
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", ...(body as object) }),
      ...(closed ? { closed } : {}),
    });
    return r.body ? JSON.parse(r.body) : null;
  };
  /** Ask, and come back once the program is on the line. */
  const ask = async (token = "a", id = 1, closed?: Promise<void>) => {
    const there = new Promise<void>((resolve) => (online = resolve));
    const answer = post(
      token,
      { id, method: "tools/call", params: { name: "agents_next", arguments: { wait: true } } },
      closed,
    ).then((j) => j.result.structuredContent);
    await Promise.race([there, answer]);
    return { answer };
  };
  /** This sign-in no longer stands: its person was suspended, or it ran out. */
  const refuse = (token: string): void => void out.add(token);
  return { server, jobs, post, ask, calls, waiting, gaveBack, returned, refuse, asks: () => asks };
}

test("a waiting program gets a job the moment it is queued, and not one queued for another program", async () => {
  const r = rig();
  const { answer } = await r.ask();
  assert.equal(r.server.jobQueued("agt_b"), 0);
  assert.equal(r.asks(), 1, "it did not look for a job that is not its own");
  r.jobs.push("one");
  assert.equal(r.server.jobQueued("agt_a"), 1);
  assert.equal((await answer).data.job.jobId, "one");
  assert.equal(r.server.jobQueued("agt_a"), 0, "nobody is left on the line");
});

test("a job that is there already is given at once, and one queued while it looks is not missed", async () => {
  const there = rig();
  there.jobs.push("one");
  assert.equal((await (await there.ask()).answer).data.job.jobId, "one");
  const between = rig({
    onAsk: (n) => {
      if (n !== 1) return;
      between.jobs.push("two");
      between.server.jobQueued("agt_a");
    },
  });
  assert.equal((await (await between.ask()).answer).data.job.jobId, "two");
});

test("nothing comes: it answers no job after its time, counts as waiting and not as work, and is told to nobody as a call", async () => {
  const r = rig({ jobWaitMs: 20 });
  assert.equal((await (await r.ask()).answer).data.job, null);
  assert.deepEqual(r.waiting, ["agt_a"]);
  assert.deepEqual(r.calls, []);
  assert.equal(r.server.jobQueued("agt_a"), 0);
});

test("a program that hung up, cancelled or was removed takes no job", async () => {
  const left = rig();
  let hangUp: () => void = () => undefined;
  const a = await left.ask("a", 1, new Promise<void>((resolve) => (hangUp = resolve)));
  hangUp();
  await now(a.answer);
  const cancelled = rig();
  const b = await cancelled.ask("a", 7);
  await cancelled.post("a", { method: "notifications/cancelled", params: { requestId: 7 } });
  await now(b.answer);
  const removed = rig();
  const c = await removed.ask();
  removed.server.end("ses_a");
  assert.ok((await now(c.answer)).error);
  for (const r of [left, cancelled, removed]) {
    r.jobs.push("one");
    assert.equal(r.server.jobQueued("agt_a"), 0);
    assert.equal(r.asks(), 1);
    assert.deepEqual(r.jobs, ["one"], "the job is still there for the next time it asks");
  }
});

test("two lines of one program: a job goes to one, and the other stays on the line", async () => {
  const r = rig();
  const a = await r.ask("a", 1);
  const b = await r.ask("a", 2);
  r.jobs.push("one");
  assert.equal(r.server.jobQueued("agt_a"), 2);
  const first = await Promise.race([a.answer, b.answer]);
  assert.equal(first.data.job.jobId, "one");
  r.jobs.push("two");
  r.server.jobQueued("agt_a");
  const both = [(await a.answer).data.job.jobId, (await b.answer).data.job.jobId].sort();
  assert.deepEqual(both, ["one", "two"]);
});

test("one program holds a few lines at most: the next is answered at once", async () => {
  const r = rig();
  const held = [];
  for (let i = 1; i <= 4; i++) held.push(await r.ask("a", i));
  assert.equal((await now((await r.ask("a", 5)).answer)).data.job, null);
  await r.ask("b", 1);
  assert.equal(r.server.jobQueued("agt_b"), 1, "another program still waits");
  r.server.end("ses_a");
  r.server.end("ses_b");
  await now(Promise.all(held.map((h) => h.answer)));
});

test("the whole Space holds 200 lines at most: the next is answered at once, whoever asks", async () => {
  const r = rig();
  const held = [];
  for (let p = 0; p < 50; p++) for (let i = 1; i <= 4; i++) held.push(await r.ask(`p${p}`, i));
  assert.equal((await now((await r.ask("late", 1)).answer)).data.job, null);
  assert.equal(r.server.jobQueued("agt_late"), 0);
  for (let p = 0; p < 50; p++) r.server.end(`ses_p${p}`);
  await now(Promise.all(held.map((h) => h.answer)));
});

test("a person suspended while their program waits: the open call is given no job", async () => {
  const r = rig();
  const { answer } = await r.ask();
  r.refuse("a");
  r.jobs.push("one");
  assert.equal(r.server.jobQueued("agt_a"), 1);
  assert.equal((await now(answer)).data.job, null);
  assert.equal(r.asks(), 1, "it did not look again");
  assert.deepEqual(r.jobs, ["one"]);
});

// a job is taken by the look, and the app can leave at any moment after it: while Vyre looks, and while it reads the chat the job is in
for (const when of ["while it looks", "while the chat of the job is read"] as const)
  for (const how of ["hung up", "cancelled", "was removed"] as const)
    for (const wait of [true, false])
      test(`a program that ${how} ${when}${wait ? "" : ", without wait"}: the job is given back, once`, async () => {
        let hangUp: () => void = () => undefined;
        const closed = new Promise<void>((resolve) => (hangUp = resolve));
        const leave = async (): Promise<void> => {
          if (how === "hung up") hangUp();
          else if (how === "cancelled")
            await r.post("a", { method: "notifications/cancelled", params: { requestId: 1 } });
          else r.server.end("ses_a");
          await new Promise((resolve) => setImmediate(resolve));
        };
        const r = rig(when === "while it looks" ? { onAsk: leave } : { onBind: leave });
        r.jobs.push("one");
        const said = await now(
          r.post(
            "a",
            { id: 1, method: "tools/call", params: { name: "agents_next", arguments: wait ? { wait } : {} } },
            closed,
          ),
        );
        assert.equal(said.result.structuredContent.data?.job ?? null, null);
        await now(r.returned);
        assert.deepEqual(r.gaveBack, ["one"]);
        assert.deepEqual(r.jobs, ["one"]);
        assert.deepEqual(r.calls, [], "it is no work of the app");
      });

test("a job that reaches the program is not given back, also when its time runs out while Vyre looks", async () => {
  const r = rig({ jobWaitMs: 1, onAsk: () => new Promise((resolve) => setTimeout(resolve, 20)) });
  r.jobs.push("one");
  assert.equal((await (await r.ask()).answer).data.job.jobId, "one");
  assert.deepEqual(r.gaveBack, []);
});

test("the chat of a job cannot be saved: the program does not get the job, and it is given back", async () => {
  const r = rig({
    keepThread: () => {
      throw new Error("disk full");
    },
  });
  r.jobs.push("one");
  const said = await r.post("a", { id: 1, method: "tools/call", params: { name: "agents_next", arguments: {} } });
  assert.ok(said.error, JSON.stringify(said));
  assert.deepEqual(r.gaveBack, ["one"]);
});
