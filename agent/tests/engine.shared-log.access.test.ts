// The access check behind a shared session log (engine/loop.ts screenFor): whether the person whose turn it is may read what another person's turn read is asked as a question,
// never by making the read again. ToolSession.mayRead runs the checks a call makes before anything runs and then the pipeline's decision (Invoke.decide); the invoke itself is never
// called, so no outside service is reached and no audit row is written. api-tools hands the loop exactly that.
import test from "node:test";
import assert from "node:assert/strict";
import { createToolSession } from "../src/tools/index.ts";
import type { CallDeps } from "../src/tools/call.ts";
import { ctx, loadGenerated } from "../src/tools/harness.ts";
import { createApiTools } from "../src/drivers/open/api-tools.ts";
import type { Invoke } from "../../host/src/invoke.ts";

function rig(answer: (cap: string, input: unknown, actingFor: string | undefined) => boolean) {
  const loaded = loadGenerated();
  const invoked: string[] = [];
  const decided: Array<{ cap: string; input: unknown; actingFor?: string; principal: string }> = [];
  const invoke = (async (cap: string) => {
    invoked.push(cap);
    throw new Error("a check must never make the call");
  }) as unknown as Invoke;
  invoke.decide = async (cap, input, seed) => {
    decided.push({ cap, input, principal: seed.principal.id, ...(seed.actingFor ? { actingFor: seed.actingFor } : {}) });
    return answer(cap, input, seed.actingFor);
  };
  const deps: CallDeps = {
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    invoke,
    levelFor: () => null,
    canEngineer: () => false,
    traceId: () => "trace_fixed",
  };
  const read = loaded.catalog.all.find((t) => loaded.defaults.has(t.name) && t.effects === "read" && t.toolset !== "engineer")!;
  const write = loaded.catalog.all.find((t) => loaded.defaults.has(t.name) && t.effects !== "read" && t.toolset !== "engineer")!;
  return { session: createToolSession(deps), invoked, decided, read, write };
}

test("mayRead asks the pipeline's decision as the current person and never makes the call", async () => {
  const r = rig((_c, _i, who) => who === "per_dana");
  assert.equal(await r.session.mayRead(ctx(), r.read.name, {}), true);
  assert.equal(await r.session.mayRead(ctx({ asker: "per_ben" }), r.read.name, {}), false);
  assert.deepEqual(r.invoked, [], "no call, so no outside service and no audit row");
  assert.deepEqual(
    r.decided.map((d) => [d.cap, d.actingFor]),
    [
      [r.read.cap, "per_dana"],
      [r.read.cap, "per_ben"],
    ],
  );
});

test("mayRead says no without asking for anything that is not a read, and for a tool the catalog does not hold (a plugin's or a connection's)", async () => {
  const r = rig(() => true);
  assert.equal(await r.session.mayRead(ctx(), r.write.name, {}), false);
  assert.equal(await r.session.mayRead(ctx(), "mcp__somewhere__fetch", {}), false);
  assert.deepEqual(r.decided, []);
  assert.deepEqual(r.invoked, []);
});

test("api-tools hands the loop the session's mayRead for the person of the turn, and never calls the tool", async () => {
  const seen: Array<{ asker: string; name: string }> = [];
  const session = {
    toolsFor: () => ({ level: "manage", listed: [], searchable: [] }),
    loaded: () => new Set<string>(),
    async call() {
      throw new Error("a check must never make the call");
    },
    async mayRead(c: { asker: string }, name: string) {
      seen.push({ asker: c.asker, name });
      return name === "records_get";
    },
  } as never;
  const tools = createApiTools({ session, space: "s", system: async () => [] });
  const context = await tools.context({ agent: { id: "agt" } } as never, { threadId: "thr", turnId: "trn", agent: { id: "agt" }, asker: "ben" } as never);
  assert.equal(await context.mayRead!("records_get", { id: "rec_1" }), true);
  assert.equal(await context.mayRead!("mail_send", {}), false);
  assert.deepEqual(seen, [
    { asker: "ben", name: "records_get" },
    { asker: "ben", name: "mail_send" },
  ]);
});
