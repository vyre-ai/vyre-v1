// home.undo_item: Undo on one item of my own digest runs the decision's own undo as me, and only an undo a digest may carry. A digest is written by an assistant, so what it names is checked, never trusted.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf } from "../fixtures/db.ts";
import { alice, assistant, bob, hex, host, item, newDigest, NOW, HOUR } from "../fixtures/seed.ts";

const RUN = hex("run", 1);
async function written(h: ReturnType<typeof harness>, undo: unknown) {
  const { digestId } = await h.call(
    "home.write_digest",
    newDigest({ items: [item("decision", "Booked the call", { at: NOW - HOUR, undo })] }),
    assistant,
  );
  return digestId as string;
}

test("Undo runs the run's own undo as the person, with an input built from the run id alone", async () => {
  const h = harness({ calls: { "runs.undo": () => ({ undone: 3 }) } });
  const digestId = await written(h, { cap: "runs.undo", input: { runId: RUN, reason: "ignored" } });
  const out = await h.call("home.undo_item", { digestId, index: 0 }, alice);
  assert.deepEqual(out, { undone: true, result: { undone: 3 } });
  assert.deepEqual(h.calls.filter((c) => c.cap === "runs.undo").map((c) => c.input), [{ runId: RUN }]);
});

test("a digest that names any other capability to run is refused and nothing runs", async () => {
  const h = harness({ calls: { "members.remove": () => ({}), "runs.undo": () => ({}) } });
  const other = await written(h, { cap: "members.remove", input: { personId: "usr_bob" } });
  const badRun = await written(h, { cap: "runs.undo", input: { runId: "../../x" } });
  for (const digestId of [other, badRun]) {
    const e = await h.call("home.undo_item", { digestId, index: 0 }, alice).catch((x: unknown) => x);
    assert.equal(codeOf(e), "validation.precondition_failed");
  }
  assert.deepEqual(h.calls, []);
});

test("an item with no undo, an item that is not there, and someone else's digest are all refused", async () => {
  const h = harness({ calls: { "runs.undo": () => ({}) } });
  const none = await h.call(
    "home.write_digest",
    newDigest({ items: [item("finished", "Intake review", { at: NOW - HOUR })] }),
    assistant,
  );
  const withUndo = await written(h, { cap: "runs.undo", input: { runId: RUN } });
  const code = async (digestId: string, index: number, who = alice) =>
    codeOf(await h.call("home.undo_item", { digestId, index }, who).catch((x: unknown) => x));
  assert.equal(await code(none.digestId, 0), "validation.precondition_failed");
  assert.equal(await code(withUndo, 3), "validation.not_found");
  assert.equal(await code(withUndo, 0, bob), "validation.not_found");
  assert.equal(await code("dgs_nope", 0), "validation.not_found");
  assert.deepEqual(h.calls, []);
});

test("when the run's own undo refuses, the refusal reaches the person and the digest is left as it was", async () => {
  const h = harness({
    calls: {
      "runs.undo": () => {
        throw Object.assign(new Error("on hold"), { error: { code: "permission.on_hold" } });
      },
    },
  });
  const digestId = await written(h, { cap: "runs.undo", input: { runId: RUN } });
  const e = await h.call("home.undo_item", { digestId, index: 0 }, alice).catch((x: unknown) => x);
  assert.equal((e as Error).message, "on hold");
  assert.equal((await h.call("home.digest", {}, alice)).digest.items[0].title, "Booked the call");
});

// ---- bound to its run, and only a person presses ----

test("at write an undo is kept only for runs.undo of one run, and the item is bound to that run", async () => {
  const h = harness();
  const kept = await written(h, { cap: "runs.undo", input: { runId: RUN, reason: "ignored", extra: 1 } });
  const digest = (await h.call("home.digest", {}, alice)).digest;
  assert.deepEqual(digest.items[0].undo, { cap: "runs.undo", input: { runId: RUN } }, "nothing but the run id is kept");
  assert.deepEqual(digest.items[0].subject, { type: "run", id: RUN }, "the item names the run it can undo");
  void kept;
  const other = harness();
  await written(other, { cap: "members.remove", input: { personId: "usr_bob" } });
  assert.equal((await other.call("home.digest", {}, alice)).digest.items[0].undo, undefined, "another capability's undo is stripped when written");
});

test("an item about one run cannot carry the undo of another", async () => {
  const h = harness();
  const { digestId } = await h.call(
    "home.write_digest",
    newDigest({
      items: [item("decision", "Booked", { at: NOW - HOUR, subject: { type: "run", id: hex("run", 2) }, undo: { cap: "runs.undo", input: { runId: RUN } } })],
    }),
    assistant,
  );
  const d = (await h.call("home.digest", {}, alice)).digest;
  assert.equal(d.items[0].undo, undefined);
  const e = await h.call("home.undo_item", { digestId, index: 0 }, alice).catch((x: unknown) => x);
  assert.equal(codeOf(e), "validation.precondition_failed");
});

test("an agent, even acting for the person, and the system cannot press Undo", async () => {
  const h = harness({ calls: { "runs.undo": () => ({}) } });
  const digestId = await written(h, { cap: "runs.undo", input: { runId: RUN } });
  for (const who of [assistant, host]) {
    const e = await h.call("home.undo_item", { digestId, index: 0 }, { ...who, actingFor: alice.id }).catch((x: unknown) => x);
    assert.equal(codeOf(e), "permission.role_lacks_permission");
  }
  assert.deepEqual(h.calls, []);
});
