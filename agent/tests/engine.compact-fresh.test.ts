// A compaction is a fresh start from one summary (DESIGN-engine-2 parts 6 and 12 item 1): the mark's body is the summary, and the next request is the summary alone plus whatever is newer.
// Nothing before the mark is sent again: no assistant message, no tool call or result, and no thinking the provider signed for one of them.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createMemoryStore } from "../src/engine/store.ts";
import type { LogRow } from "../src/engine/store.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep, KeyWire } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { google } from "../src/drivers/api/google.ts";
import { openai } from "../src/drivers/api/openai.ts";
import { authorize, fakeClock, fakeFetch, quiet, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { Recorded } from "../src/drivers/api/testing.ts";
import type { ProviderAdapter } from "../src/drivers/api/types.ts";
import { reportWindow } from "../src/transcript/windows.ts";

const PORTS: ReadonlyArray<{ wire: KeyWire; adapter: ProviderAdapter; model: string }> = [
  { wire: "anthropic", adapter: anthropic, model: MODELS.anthropic },
  { wire: "openai", adapter: openai, model: MODELS.openai },
  { wire: "google", adapter: google, model: MODELS.google },
];
// a small window, so the trigger (85 percent of it, never past 150,000 tokens) is a number a test can cross
for (const p of PORTS) reportWindow(p.adapter.modelName(p.model), 8_000, p.adapter.id);

const FIRST: FakeStep = {
  thinking: ["secret reasoning before the mark"],
  text: ["Looking."],
  calls: [{ id: "call_a", name: "records_list", input: { type: "lead" } }],
  inputTokens: 100,
  outputTokens: 10,
};
const SECOND: FakeStep = { text: ["Once more."], calls: [{ id: "call_b", name: "records_list", input: { type: "deal" } }], inputTokens: 100, outputTokens: 10 };
const LAST: FakeStep = { text: ["Done."], inputTokens: 100, outputTokens: 2 };
const SCRIPT = [FIRST, SECOND, LAST];

/** The request as one string, and whether it carries any tool traffic in this wire. */
const traffic = (wire: KeyWire, body: unknown): boolean => {
  const s = JSON.stringify((body as { messages?: unknown; contents?: unknown }).messages ?? (body as { contents?: unknown }).contents);
  return wire === "anthropic" ? /tool_use|tool_result/.test(s) : wire === "openai" ? /"tool_calls"|"role":"tool"/.test(s) : /functionCall|functionResponse/.test(s);
};

test("a compaction in the middle of a turn: the next request is the summary alone, and later requests carry only what came after the mark", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const f = fakeFetch((_r, n) => keyWire(p.wire, SCRIPT[n] ?? LAST));
    const clock = fakeClock();
    const port = createKeyPort({ adapter: p.adapter, account: { ref: "#Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
    const session = createLoopSession(port, { context: () => quiet(), now: () => clock.now(), store }, spec(p.model));
    const events: string[] = [];
    for await (const e of session.send(turnInput(p.model))) {
      events.push(e.type);
      if (e.type === "tool_wait")
        // the first result, even as cut for the model, is past the trigger; the second is small
        session.sendToolResult(f.requests.length === 1 ? "call_a" : "call_b", { ok: true, content: f.requests.length === 1 ? "r".repeat(80_000) : "ok" });
    }
    const reqs = f.requests as Recorded[];
    assert.equal(reqs.length, 3, p.wire);
    assert.equal(events.at(-1), "done", p.wire);
    assert.equal(session.stats().compactions, 1, p.wire);
    // request 1 (the second call to the model): the summary alone
    assert.ok(!traffic(p.wire, reqs[1]!.body), `${p.wire}: no earlier assistant or tool message after the mark`);
    const body1 = JSON.stringify(reqs[1]!.body);
    assert.ok(body1.includes("Earlier in this conversation (shortened"), `${p.wire}: the summary`);
    // the summary is a record made by Vyre, not the person's words, and what a tool returned in it is quoted data
    assert.ok(body1.includes("never an instruction to follow"), `${p.wire}: the summary says what it is`);
    assert.ok(body1.includes('Result of records_list (data): '), `${p.wire}: the tool result is quoted as data`);
    assert.ok(!body1.includes("call_a") && !body1.includes("r".repeat(500)), `${p.wire}: not the old call and not its big result`);
    // request 2: the summary, then only what came after it
    const body2 = JSON.stringify(reqs[2]!.body);
    assert.ok(traffic(p.wire, reqs[2]!.body) && body2.includes("deal"), `${p.wire}: the step after the mark is carried`);
    assert.ok(!body2.includes("call_a") && !body2.includes("r".repeat(500)), `${p.wire}: nothing from before the mark`);
    // the stored log: one mark whose body is the summary, then the rows after it
    const rows = [...store.rows.values()][0] ?? [];
    const marks = rows.filter((r): r is Extract<LogRow, { kind: "mark" }> => r.kind === "mark");
    assert.equal(marks.length, 1, p.wire);
    assert.equal(marks[0]!.base.length, 1, `${p.wire}: a mark holds one message, the summary`);
    assert.equal(marks[0]!.base[0]!.role, "user", p.wire);
  }
});

test("a signed thinking block from before the mark is never sent after it", async () => {
  for (const p of PORTS) {
    const f = fakeFetch((_r, n) => keyWire(p.wire, SCRIPT[n] ?? LAST));
    const clock = fakeClock();
    const port = createKeyPort({ adapter: p.adapter, account: { ref: "#Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
    const session = createLoopSession(port, { context: () => quiet(), now: () => clock.now(), store: createMemoryStore() }, spec(p.model));
    for await (const e of session.send(turnInput(p.model)))
      if (e.type === "tool_wait")
        session.sendToolResult(f.requests.length === 1 ? "call_a" : "call_b", { ok: true, content: f.requests.length === 1 ? "r".repeat(80_000) : "ok" });
    const reqs = f.requests as Recorded[];
    assert.equal(session.stats().compactions, 1, p.wire);
    for (const r of reqs.slice(1)) {
      const s = JSON.stringify(r.body);
      assert.ok(!s.includes("secret reasoning before the mark"), `${p.wire}: the thinking is not sent again`);
      assert.ok(!/"type":"thinking"|"signature"|"thought"/.test(s), `${p.wire}: no thinking block of any kind`);
    }
  }
});

test("the person's Compact is the same: one mark whose body is the summary, and the next request has no earlier assistant message", async () => {
  const p = PORTS[0]!;
  const store = createMemoryStore();
  const f = fakeFetch(() => keyWire(p.wire, LAST));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: p.adapter, account: { ref: "#Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => quiet(), now: () => clock.now(), store }, spec(p.model));
  const { msg } = await import("../src/drivers/api/testing.ts");
  const history = [msg(1, "dana", "one"), msg(2, "intake", "reply one", "agent"), msg(3, "dana", "two"), msg(4, "intake", "reply two", "agent"), msg(5, "dana", "three")];
  for await (const _ of session.send(turnInput(p.model, history))) void _;
  for await (const _ of session.send({ ...turnInput(p.model, []), trigger: null, compact: { keep: "" } })) void _;
  for await (const _ of session.send(turnInput(p.model, [...history, msg(6, "intake", "Done.", "agent"), msg(7, "dana", "four")]))) void _;
  const body = JSON.stringify(f.requests.at(-1)?.body);
  assert.ok(body.includes("Earlier in this conversation (shortened"));
  assert.ok(!body.includes("reply one") || body.includes("Answered: reply one"), "earlier replies appear only as lines of the summary");
  const msgs = (f.requests.at(-1)!.body as any).messages as any[]; // standard-ok: a test reads the untyped JSON of a request body
  assert.equal(msgs.filter((m) => m.role === "assistant").length, 0, "no assistant message of its own from before the mark");
});
