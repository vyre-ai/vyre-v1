// A memory an agent wrote from a record remembers which fields the person it worked for did not see then: a field hidden from them later is one it still knows.
import test from "node:test";
import assert from "node:assert/strict";
import { keepReadsIn, keptReads } from "../../../host/src/seams/answer-kept.ts";
import { noteRead } from "../../../host/src/seams/answer-reads.ts";
import { handlers } from "../handlers/index.ts";
import { ensure } from "../projections.ts";
import { keepSources, sourcesOf } from "../read-words.ts";
import { harness } from "../fixtures/harness.ts";

const AGENT = "agt_intake", DANA = "usr_dana", MAYA = "usr_maya";
const deal = { type: "record", id: "rec_deal" };
type Run = (ctx: unknown, input: unknown) => Promise<unknown>;
const run = (cap: string, ctx: unknown, input: unknown) => (handlers as unknown as Record<string, Run>)[cap]!(ctx, input);
let n = 0;
function agent() {
  const h = harness({ principal: { kind: "agent", id: AGENT } } as never);
  return { h, working: (actingFor: string) => Object.assign(h.ctx, { actingFor, thread: `thr_u${++n}` }) };
}
const hiddenIs = (t: { after(f: () => void): void }) => {
  const now = { hidden: [] as string[] };
  keepReadsIn(null, null, { unseenBy: () => now.hidden, seesAll: () => true });
  t.after(() => keepReadsIn(null));
  return now;
};

test("a fact keeps the fields its person did not see, whoever's agent opens it later", async (t) => {
  const now = hiddenIs(t);
  now.hidden = ["pay"];
  const { h, working } = agent();
  const first = working(DANA);
  noteRead({ thread: first.thread!, agent: AGENT, asker: DANA, resource: deal });
  await run("memory.remember", first, { text: "The deal closes on Friday", agentId: AGENT, threadId: first.thread });
  const id = String(h.rows("SELECT id FROM memory_facts")[0]?.["id"]);
  now.hidden = ["pay", "name"];
  const later = working(DANA);
  await run("memory.fact.get", later, { factId: id });
  assert.deepEqual(keptReads(later.thread!, AGENT).find((r) => r.type === "record")?.unseen, { [DANA]: ["pay"] }, "as it was when it was read, not as it is now");
});

test("words from two reads: only a field they did not see either time was never read", (t) => {
  const now = hiddenIs(t);
  const { h, working } = agent();
  ensure(h.db);
  const to = { kind: "fact", id: "fct_1" } as const;
  const kept = () => sourcesOf(h.db, [to]).map((r) => r.unseen);
  for (const [hidden, left] of [[["pay", "notes"], ["pay", "notes"]], [["pay", "name"], ["pay"]], [[], []], [["pay"], []]] as const) {
    now.hidden = [...hidden];
    const ctx = working(DANA);
    noteRead({ thread: ctx.thread!, agent: AGENT, asker: DANA, resource: deal });
    keepSources(ctx as never, to);
    assert.deepEqual(kept(), [{ [DANA]: left }]);
  }
});

test("a memory saved before this was kept: a new read does not say the old one missed a field", (t) => {
  const now = hiddenIs(t);
  const { h, working } = agent();
  ensure(h.db);
  h.db.run("INSERT INTO memory_read (kind, id, resource_type, resource_id, person) VALUES ('fact', 'fct_2', 'record', 'rec_deal', ?)", MAYA);
  now.hidden = ["pay"];
  const ctx = working(MAYA);
  noteRead({ thread: ctx.thread!, agent: AGENT, asker: MAYA, resource: deal });
  keepSources(ctx as never, { kind: "fact", id: "fct_2" });
  assert.deepEqual(sourcesOf(h.db, [{ kind: "fact", id: "fct_2" }]).map((r) => r.unseen), [{ [MAYA]: [] }]);
});
