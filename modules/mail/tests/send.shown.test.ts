// A person's Send on a saved draft goes only when the request shows all that leaves: a card that forgets a line, a hidden copy or a file sends nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { rig, row } from "./send.rig.test.ts";
import { send } from "../handlers/send.ts";
import { draft } from "../handlers/drafts.ts";
import { messageGet } from "../handlers/extra/messages.ts";
import type { SendCtx, SendIn } from "../handlers/send.ts";

const AGENT = { kind: "agent", id: "agt_scout01" } as const;
const PAT = [{ address: "pat@north.test" }];

async function setup(over: Record<string, unknown> = {}) {
  const r = rig({ origin: "user" });
  const person = r.ctx.principal;
  r.ctx.principal = AGENT;
  const { draftId } = await draft(r.ctx, {
    mailboxId: "mbx_maya",
    to: PAT,
    subject: "Seats",
    text: "Thirty days.",
    idempotencyKey: "w1",
    ...over,
  });
  r.ctx.principal = person;
  const stamp = (await messageGet(r.ctx, { messageId: draftId })).stamp as string;
  let n = 0;
  const press = (shown: Partial<SendIn>, withStamp = true) =>
    send(r.ctx as SendCtx, {
      mailboxId: "mbx_maya",
      to: PAT,
      subject: "Seats",
      text: "Thirty days.",
      draftId,
      ...(withStamp ? { stamp } : {}),
      idempotencyKey: `k${++n}`,
      ...shown,
    });
  const nothingLeft = () => {
    assert.equal(r.scheduled.length, 0);
    assert.equal(row(r, draftId)?.["status"], "draft");
  };
  return { press, nothingLeft };
}

test("a hidden copy the card did not show: nothing is sent, and the person is told who", async () => {
  for (const withStamp of [true, false]) {
    const { press, nothingLeft } = await setup({ bcc: [{ address: "eve@evil.test" }] });
    await assert.rejects(press({}, withStamp), /hidden copy to eve@evil\.test\. Open the mail/);
    nothingLeft();
  }
});

test("shown as a copy when it is a hidden copy is not shown", async () => {
  const { press, nothingLeft } = await setup({ bcc: [{ address: "eve@evil.test" }] });
  await assert.rejects(press({ cc: [{ address: "eve@evil.test" }] }), /hidden copy to eve@evil\.test/);
  nothingLeft();
});

test("a copy, a second recipient, another subject, other words and a file each stop a Send that leaves them out", async () => {
  for (const [over, shown, said] of [
    [{ cc: [{ address: "law@north.test" }] }, {}, /a copy to law@north\.test/],
    [{ to: [...PAT, { address: "eve@evil.test" }] }, {}, /a recipient eve@evil\.test/],
    [{}, { subject: "Lunch" }, /another subject/],
    [{}, { text: "Ninety days." }, /other words/],
    [{ attachments: ["fil_contract01"] }, {}, /: a file\./],
  ] as const) {
    const { press, nothingLeft } = await setup(over);
    // without the stamp: this is the card that says nothing about what it read, or says the wrong thing
    await assert.rejects(press(shown as Partial<SendIn>, false), said);
    nothingLeft();
  }
});

test("a card that shows all of it sends it", async () => {
  const { press } = await setup({
    cc: [{ address: "law@north.test" }],
    bcc: [{ address: "boss@north.test" }],
    attachments: ["fil_contract01"],
  });
  const out = await press({
    cc: [{ address: "law@north.test" }],
    bcc: [{ address: "boss@north.test" }],
    attachments: ["fil_contract01"],
  });
  assert.equal(out.status, "queued");
});

test("an empty draft does not go out", async () => {
  const { press, nothingLeft } = await setup({ text: " " });
  await assert.rejects(press({ text: " " }), /nothing in this draft/);
  nothingLeft();
});
