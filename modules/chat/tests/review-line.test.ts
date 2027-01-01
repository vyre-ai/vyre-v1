// The line that says an agent's files wait for your OK changes once the change is approved or thrown away.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers } from "../impl.ts";
import { DANA, assertEventsConform, harness } from "../fixtures/harness.ts";

type Made = { channel: { mainThreadId: string }; message: { messageId: string } };
const H = handlers as unknown as Record<string, (c: unknown, i: unknown) => Promise<Made>>;

test("an approved change turns its line into saved, a discarded one into not saved, and no other line moves", async () => {
  const h = harness();
  const c = (await H["channels.create"]!(h.person(DANA), { name: "room", visibility: "public", idempotencyKey: "k1" })).channel;
  const t = c.mainThreadId;
  const ids: string[] = [];
  for (const [i, changesetId] of ["chg_1", "chg_2", "chg_10"].entries()) {
    const m = await H["chat.post"]!(h.person(DANA), { threadId: t, body: `m${i}`, idempotencyKey: `m${i}` });
    const id = m.message.messageId;
    ids.push(id);
    h.db.run("UPDATE chat_message SET blocks = ? WHERE id = ?", JSON.stringify([{ type: "turn_status", v: 1, id: `blk_${i}`, data: { state: "review", text: "a.txt waits", changesetId, saved: "a.txt is saved to the folder.", dropped: "a.txt was not saved." } }]), id);
  }
  const data = (id: string) => JSON.parse(String(h.rows("SELECT blocks FROM chat_message WHERE id = ?", id)[0]!["blocks"]))[0].data;
  const run = (name: string, changesetId: string) => consumers["chat.review_line"].run(h.as({ kind: "service", id: "svc_host" }), { name, payload: { changesetId } });
  await run("changeset.approved", "chg_1");
  assert.deepEqual(data(ids[0]!), { state: "note", text: "a.txt is saved to the folder." });
  assert.equal(data(ids[1]!).state, "review");
  assert.equal(data(ids[2]!).state, "review", "chg_10 is not chg_1");
  await run("changeset.discarded", "chg_2");
  assert.deepEqual(data(ids[1]!), { state: "note", text: "a.txt was not saved." });
  assert.deepEqual(assertEventsConform(h), []);
});
