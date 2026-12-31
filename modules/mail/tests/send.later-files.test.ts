// A mail that leaves later carries the files as they were when Send or Allow was pressed.
import test from "node:test";
import assert from "node:assert/strict";
import { send, type SendIn } from "../handlers/send.ts";
import { pinFiles } from "../../../lib/pinned-files.ts";
import { codeOf, NOW } from "../fixtures/harness.ts";
import { rig, row, sendIn, type Rig } from "./send.rig.test.ts";

const HOUR = 3_600_000;
const due = (r: Rig): SendIn => r.scheduled[0]!.input as unknown as SendIn;
const later = () => sendIn({ attachments: ["fil_contract01"], sendAt: NOW + HOUR });

test("an unchanged file leaves with the mail at its time", async () => {
  const r = rig();
  await send(r.ctx, later());
  assert.equal((await send(r.ctx, due(r))).status, "sent");
  assert.equal(r.sent().length, 1);
});

for (const [what, change] of [["new contents", { version: 2 }], ["a new name", { name: "other.pdf" }]] as const) {
  test(`a file with ${what} keeps the mail here, as a draft that says why`, async () => {
    const r = rig();
    const queued = await send(r.ctx, later());
    r.state.files["fil_contract01"] = change;
    const out = await send(r.ctx, due(r));
    assert.equal(out.status, "held");
    assert.match(out.note!, /fil_contract01\.pdf.*changed after you said to send it/);
    assert.equal(r.sent().length, 0);
    assert.equal(row(r, queued.messageId!)!.status, "draft");
  });
}

test("a file that changed between the yes and the wait does not start waiting", async () => {
  const r = rig();
  const unpin = pinFiles([{ fileId: "fil_contract01", version: 1, name: "fil_contract01.pdf" }]);
  r.state.files["fil_contract01"] = { version: 2 };
  await assert.rejects(send(r.ctx, later()), (e) => codeOf(e) === "validation.precondition_failed");
  assert.equal(r.scheduled.length, 0);
  unpin();
});
