// A held delete says the name of the thing. A yes after it was renamed deletes nothing: the person agreed to the name they read.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import { alice, as, bot, parkInput } from "../fixtures/seed.ts";
import { bindPayloadHash } from "../../../lib/payload-hasher.ts";
import { findHold } from "../projections.ts";

const person = { id: alice.id, kind: "person" as const, device: "dev_1" };

async function waiting(t: { after(f: () => void): void }) {
  bindPayloadHash((() => "h") as never);
  t.after(() => bindPayloadHash(null));
  const h = harness({ readAs: true });
  const now: { name: string | undefined } = { name: "Payroll" };
  h.callee("access.principals.get", () => ({ principal: { name: "Mira" } }));
  h.callee("files.get", () => {
    if (now.name === undefined) throw new Error("not now");
    return { file: { name: now.name } };
  });
  const p = (await h.call("gate.park", { ...parkInput({ capName: "files.delete", input: { fileId: "f_1" }, act: "delete" }), payloadHash: "h" }, as(bot))) as { holdId: string; taskId: string };
  const card = h.callsTo("tasks.create")[0]!.input as { blocks: unknown[] };
  h.callee("tasks.get", () => ({ task: { state: "todo", blocks: card.blocks } }));
  const deleted: string[] = [];
  h.callee("files.delete", (i: { fileId: string }) => (deleted.push(i.fileId), { ok: true }));
  h.callee("gate.deny", () => ({ ok: true }));
  const approvalToken = h.sealToken({ task: p.taskId, hold: p.holdId, decision: "dec_1", hash: "h", by: alice.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 });
  const yes = (): Promise<unknown> => h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken }, person);
  return { h, now, deleted, yes, card, held: () => findHold(h.db, p.holdId)! };
}

test("a yes after a rename deletes nothing, and the question closes with the new name", async (t) => {
  const { h, now, deleted, yes, card } = await waiting(t);
  assert.equal((card.blocks[0] as { data: { gone: string } }).data.gone, "Payroll");
  now.name = "Board minutes";
  await assert.rejects(yes(), (e) => reasonOf(e) === "closed" && /Board minutes/.test((e as Error).message + JSON.stringify(e)));
  assert.deepEqual(deleted, []);
  assert.match((h.callsTo("gate.deny")[0]!.input as { note: string }).note, /Board minutes/);
});

test("a name that can not be read at the yes deletes nothing and keeps the question; once it reads the same, the yes goes through", async (t) => {
  const { now, deleted, yes, held } = await waiting(t);
  now.name = undefined;
  await assert.rejects(yes(), (e) => reasonOf(e) === "unchecked");
  assert.deepEqual(deleted, []);
  assert.equal(held().state, "held");
  now.name = "Payroll";
  await yes();
  assert.deepEqual(deleted, ["f_1"]);
});
