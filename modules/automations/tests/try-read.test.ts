// One planned connector read. The key value stays out of the send and the reply.
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { setDocumentNetwork } from "../document-network.ts";
import { setConnectorReadSender, tryConnectorRead } from "../handlers/try-read.ts";
import type { AutoCtx } from "../projections.ts";

const SENTINEL = "sk_live_SECRET";
const ctx = {} as AutoCtx;

const PLAN = {
  method: "GET",
  url: "https://api.stripe.com/v1/customers",
  vaultItemId: "vit_stripe",
};

function readInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    method: "GET",
    path: "/v1/customers",
    domains: ["api.stripe.com"],
    vaultItemId: "vit_stripe",
    keyValue: SENTINEL,
    key: SENTINEL,
    secret: SENTINEL,
    token: SENTINEL,
    authorization: SENTINEL,
    password: SENTINEL,
    value: SENTINEL,
    ...overrides,
  };
}

function assertNoSentinel(value: unknown): void {
  assert.equal(JSON.stringify(value).includes(SENTINEL), false);
}

// names resolve without the outside DNS: every app host to one public address, private.example to a private one
beforeEach(() =>
  setDocumentNetwork({
    lookup: async (h: string) => (h === "private.example" ? ["10.1.2.3"] : ["93.184.216.34"]),
    fetch: (async () => {
      throw new Error("not used");
    }) as typeof fetch,
  }),
);
afterEach(() => {
  setConnectorReadSender(null);
  setDocumentNetwork(null);
});

test("GET sends only the plan and a 204 is tested", async () => {
  let seen: unknown;
  let calls = 0;
  setConnectorReadSender(async (plan) => {
    calls += 1;
    seen = plan;
    return { status: 204, body: SENTINEL };
  });
  const out = await tryConnectorRead(ctx, readInput());
  assert.equal(calls, 1);
  assert.deepEqual(seen, PLAN);
  assert.deepEqual(out, { level: "tested", status: 204 });
  assertNoSentinel(seen);
  assertNoSentinel(out);
});

test("a 500 stays a draft and says the app had a problem", async () => {
  let seen: unknown;
  setConnectorReadSender(async (plan) => {
    seen = plan;
    return { status: 500, body: SENTINEL };
  });
  const out = await tryConnectorRead(ctx, readInput());
  assert.deepEqual(seen, PLAN);
  assert.deepEqual(out, { level: "draft", reason: "The app had a problem (500). Try again later.", status: 500 });
  assertNoSentinel(seen);
  assertNoSentinel(out);
});

test("POST without markedSafe does not send", async () => {
  let calls = 0;
  setConnectorReadSender(async () => {
    calls += 1;
    return { status: 200 };
  });
  const out = await tryConnectorRead(ctx, readInput({ method: "POST" }));
  assert.equal(calls, 0);
  assert.deepEqual(out, { level: "draft", reason: "Only a read can be tried." });
  assertNoSentinel(out);
});

test("a host outside domains does not send", async () => {
  let calls = 0;
  setConnectorReadSender(async () => {
    calls += 1;
    return { status: 200 };
  });
  const out = await tryConnectorRead(ctx, readInput({ path: "https://evil.example/v1" }));
  assert.equal(calls, 0);
  assert.deepEqual(out, { level: "draft", reason: "That host is not in the document." });
  assertNoSentinel(out);
});

test("a host that resolves to a private address does not send", async () => {
  let calls = 0;
  setConnectorReadSender(async () => {
    calls += 1;
    return { status: 200 };
  });
  const out = await tryConnectorRead(ctx, readInput({ domains: ["private.example"] }));
  assert.equal(calls, 0);
  assert.deepEqual(out, { level: "draft", reason: "That address is not a public host." });
});

test("each failed read has its own line", async () => {
  const cases: [{ status: number; failed?: "vault" | "network" }, RegExp][] = [
    [{ status: 401 }, /refused the key \(401\)/],
    [{ status: 403 }, /refused the key \(403\)/],
    [{ status: 404 }, /Nothing at that address \(404\)/],
    [{ status: 429 }, /slow down/],
    [{ status: 0, failed: "network" }, /did not answer/],
    [{ status: 0, failed: "vault" }, /did not give this read the key vit_stripe/],
  ];
  for (const [reply, line] of cases) {
    setConnectorReadSender(async () => reply);
    const out = await tryConnectorRead(ctx, readInput());
    assert.equal(out.level, "draft");
    assert.match(String(out.reason), line);
    assertNoSentinel(out);
  }
});

test("a successful read records tested and does not store the key", async () => {
  const args: unknown[][] = [];
  const ctx = {
    now: () => 5,
    db: {
      all: () => [],
      run: (_sql: string, ...rest: unknown[]) => {
        args.push(rest);
        return { changes: 1 };
      },
    },
  } as AutoCtx;
  setConnectorReadSender(async () => ({ status: 200 }));
  const out = await tryConnectorRead(ctx, readInput({ actionKey: "stripe-listcustomers" }));
  assert.deepEqual(out, { level: "tested", status: 200 });
  assert.deepEqual(args, [["stripe-listcustomers", "tested", 5]]);
  assertNoSentinel(args);
  assertNoSentinel(out);
});

test("a valid GET with no sender stays a draft", async () => {
  setConnectorReadSender(null);
  let fetched = 0;
  const prior = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetched += 1;
    return new Response(SENTINEL, { status: 200 });
  }) as typeof fetch;
  try {
    const out = await tryConnectorRead(ctx, readInput());
    assert.deepEqual(out, { level: "draft", reason: "The read did not succeed." });
    assert.equal(fetched, 0);
    assertNoSentinel(out);
  } finally {
    globalThis.fetch = prior;
  }
});

test("an agent cannot mark a write safe: a POST it marks is not sent", async () => {
  let calls = 0;
  setConnectorReadSender(async () => {
    calls += 1;
    return { status: 200 };
  });
  const agentCtx = { ...ctx, principal: { kind: "agent", id: "agt_x" } } as AutoCtx;
  const out = await tryConnectorRead(agentCtx, readInput({ method: "POST", markedSafe: true }));
  assert.deepEqual(out, { level: "draft", reason: "Only a read can be tried." });
  assert.equal(calls, 0);
});

test("the header and prefix the docs name reach the sender, and a bad header name does not", async () => {
  const plans: unknown[] = [];
  setConnectorReadSender(async (plan) => {
    plans.push(plan);
    return { status: 200 };
  });
  await tryConnectorRead(ctx, readInput({ header: "X-Api-Key", prefix: "" }));
  await tryConnectorRead(ctx, readInput({ header: "Bad Header\r\nX: y" }));
  assert.deepEqual(plans, [{ ...PLAN, header: "X-Api-Key", prefix: "" }, PLAN]);
});

test("the read is made for the person who asked, so a key in their own folder can be released to them", async () => {
  const askers: unknown[] = [];
  setConnectorReadSender(async (_plan, asker) => {
    askers.push(asker);
    return { status: 200 };
  });
  await tryConnectorRead(
    { ...ctx, principal: { kind: "agent", id: "agt_x" }, actingFor: "usr_dana", call: async () => ({ row: { value: null } }) } as unknown as AutoCtx,
    readInput(),
  );
  assert.deepEqual(askers, ["usr_dana"]);
});

test("an agent's try read keeps to the Space's internet limit", async () => {
  let calls = 0;
  setConnectorReadSender(async () => (calls++, { status: 204 }));
  const agent = (value: unknown) => ({ principal: { kind: "agent", id: "x" }, call: async () => ({ row: { value } }) }) as unknown as AutoCtx;
  const out = await tryConnectorRead(agent({ mode: "providers" }), readInput());
  assert.match(String(out.reason), /This Space limits the internet for AI/);
  assert.equal(calls, 0);
  assert.equal((await tryConnectorRead(agent({ mode: "list", hosts: ["api.stripe.com"] }), readInput())).level, "tested");
  assert.equal(calls, 1);
});
