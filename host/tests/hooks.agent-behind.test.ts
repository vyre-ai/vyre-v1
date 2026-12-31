// What an agent changed is handed to the listeners with who that was, for whom and in which chat (design part 28): an automation such a change starts must know that an agent chose the values.
import test from "node:test";
import assert from "node:assert/strict";
import { createHookRunner } from "../src/daemon/consumers.ts";
import type { HookEvent, ModuleHooks } from "../src/daemon/consumers.ts";
import { createEventChats } from "../src/daemon/event-chats.ts";
import type { Invoke } from "../src/invoke.ts";

const row = (n: number, over: object) => ({
  id: `evt_${n}`,
  seq: n,
  type: "record.updated",
  enc: 0,
  payload: new TextEncoder().encode("{}"),
  actor: "usr_dana",
  trace_id: "t".repeat(32),
  at: 1,
  depth: 0,
  ...over,
});

async function handed(rows: ReturnType<typeof row>[], chatOf: (id: string) => string | undefined): Promise<HookEvent[]> {
  const got: HookEvent[] = [];
  const hooks: ModuleHooks[] = [
    { module: "m", periodic: [], consumers: [{ name: "m.all", module: "m", on: ["record.updated"], run: (_c: unknown, e: HookEvent) => void got.push(e) }] },
  ];
  const holder: { r?: ReturnType<typeof createHookRunner> } = {};
  const invoke = (async (cap: string, input: unknown) => ({
    status: "ok",
    output: await holder.r!.handlers[cap]!({} as never, input as never),
    traceId: "t",
  })) as unknown as Invoke;
  let head = 0;
  holder.r = createHookRunner({
    space: "spc_t",
    now: () => 1,
    invoke,
    emitsOf: () => [],
    capOf: () => undefined,
    warn: (m: string, a: unknown) => assert.fail(`${m} ${JSON.stringify(a)}`),
    hooks,
    chatOfEvent: chatOf,
    db: { all: () => [], run: () => ({ changes: 1 }) },
    log: {
      read: async (q: { after?: number }) => rows.filter((e) => e.seq > (q.after ?? 0)),
      currentHead: async () => ({ seq: head }),
    },
  } as never);
  await holder.r.start();
  head = rows.length;
  await holder.r.pump();
  return got;
}

test("a listener is told which agent made a change, for whom and in which chat; a person's own change names nobody", async () => {
  const chats = createEventChats();
  chats.note(["evt_1", "evt_3"], "thr_never");
  const got = await handed(
    [
      row(1, { actor: "agt_scout", on_behalf: "usr_dana", origin: "engine" }),
      row(2, { actor: "agt_scout", on_behalf: "usr_dana", origin: "engine" }),
      row(3, { origin: "mcp" }),
      row(4, { origin: "user" }),
      row(5, { actor: "svc_host", origin: "hook" }),
    ],
    chats.of,
  );
  assert.deepEqual(
    got.map((e) => e.byAgent),
    [
      { agentId: "agt_scout", person: "usr_dana", threadId: "thr_never" },
      { agentId: "agt_scout", person: "usr_dana" }, // the chat is not known: whoever asks must then ask a person
      { person: "usr_dana", threadId: "thr_never" }, // an app from outside that acts as its person
      undefined,
      undefined,
    ],
  );
});

test("a listener is told when the server made a change in answer to something else, and not when a person or an agent did", async () => {
  const got = await handed([row(1, { origin: "user" }), row(2, { origin: "hook" }), row(3, { origin: "mcp" }), row(4, {}), row(5, { origin: "schedule" }), row(6, { origin: "engine" }), row(7, { actor: "agt_scout", on_behalf: "usr_dana", origin: "engine" })], () => undefined);
  assert.deepEqual(got.map((e) => e.byServer), [undefined, true, undefined, undefined, true, true, undefined]);
});

test("the chats of changes are kept for the newest ones only", () => {
  const chats = createEventChats(2);
  chats.note(["evt_1", "evt_2", "evt_3"], "thr_a");
  assert.deepEqual(["evt_1", "evt_2", "evt_3"].map(chats.of), [undefined, "thr_a", "thr_a"]);
});
