// Which fields an agent never saw, where two notes of one record meet: in what a post for everyone rests on, and in words whose source is kept beside them.
import test from "node:test";
import assert from "node:assert/strict";
import { keepReadsIn } from "../src/seams/answer-kept.ts";
import { asName } from "../src/seams/answer-names.ts";
import { clearReads, noteRead, noteReads, peekReads, restsOn } from "../src/seams/answer-reads.ts";
import { noteSources } from "../src/seams/made-from.ts";

const NOAH = "usr_noah";
const OMAR = "usr_omar";
const agent = "agt_1";
const deal = { type: "record", id: "rec_1" };
const at = (thread: string, asker = NOAH) => ({ thread, agent, asker });

/** `hide` says which fields nobody sees from now on. */
function world(t: { after(f: () => void): void }): (...fields: string[]) => void {
  let hidden: string[] = [];
  keepReadsIn(null, () => true, { unseenBy: () => hidden, seesAll: () => true });
  t.after(() => {
    for (const thread of ["thr_a", "thr_b"]) for (const who of [NOAH, OMAR]) clearReads(thread, agent, who);
    keepReadsIn(null);
  });
  return (...fields) => void (hidden = fields);
}
const ofDeal = (thread: string, asker = NOAH) => restsOn(thread, agent, asker).find((r) => r.id === deal.id);

for (const first of ["the whole record", "its name"])
  test(`read whole, and only its name seen while a field is hidden, ${first} first: the agent knows the field`, (t) => {
    const hide = world(t);
    const whole = (): void => (hide(), noteRead({ ...at("thr_a"), resource: deal }));
    const name = (): void => (hide("pay"), noteReads(at("thr_a"), [asName(deal)]));
    for (const step of first === "its name" ? [name, whole] : [whole, name]) step();
    assert.deepEqual(ofDeal("thr_a")?.unseen, { [NOAH]: [] });
  });

test("a field that was hidden both times was never read", (t) => {
  world(t)("pay");
  noteRead({ ...at("thr_a"), resource: deal });
  noteReads(at("thr_a"), [asName(deal)]);
  assert.deepEqual(ofDeal("thr_a")?.unseen, { [NOAH]: ["pay"] });
});

test("one read it whole and another only saw its name: what each of them did not see is kept, and nobody is left out", (t) => {
  const hide = world(t);
  noteRead({ ...at("thr_a"), resource: deal });
  hide("pay");
  noteReads(at("thr_a", OMAR), [asName(deal)]);
  for (const asker of [NOAH, OMAR]) {
    const r = ofDeal("thr_a", asker);
    assert.deepEqual(r?.unseen, { [NOAH]: [], [OMAR]: ["pay"] });
    assert.deepEqual([...(r?.askers ?? [])].sort(), [NOAH, OMAR]);
  }
});

test("words made from a record take along what was not seen when it was read, not what is hidden now", async (t) => {
  const hide = world(t);
  await noteSources({}, { agent, asker: NOAH, places: ["thr_a"] }, [{ ...deal, person: NOAH, unseen: { [NOAH]: ["pay"] } }]);
  assert.deepEqual(peekReads("thr_a", agent, NOAH)[0]?.unseen, { [NOAH]: ["pay"] });
  hide("pay");
  await noteSources({}, { agent, asker: NOAH, places: ["thr_b"] }, [{ ...deal, person: NOAH, unseen: { [NOAH]: [] } }]);
  assert.deepEqual(peekReads("thr_b", agent, NOAH)[0]?.unseen, { [NOAH]: [] });
});

test("one record behind two saved memories, read once with the field and once without: the agent knows the field, whichever comes first", async (t) => {
  world(t)("pay");
  const whole = { ...deal, person: NOAH, unseen: { [NOAH]: [] } };
  const without = { ...deal, person: NOAH, unseen: { [NOAH]: ["pay"] } };
  for (const [thread, given] of [["thr_a", [whole, without]], ["thr_b", [without, whole]]] as const) {
    await noteSources({}, { agent, asker: NOAH, places: [thread] }, given);
    assert.deepEqual(ofDeal(thread)?.unseen, { [NOAH]: [] }, thread);
  }
});
