// "Publish the form you just made" (owner's wishes, 2 January 2027): the agent that made a form for its person may ask to publish it. Nothing is public until the person presses Allow, one press. An agent that
// did not make the form, or works for somebody else, is refused as before. A booted Team daemon, a scripted model that makes the agent's tool calls.
import test from "node:test";
import assert from "node:assert/strict";
import { world, type Step } from "./support/agentpc-world.ts";
import { waitFor } from "./support/eco-live.ts";

const call = (name: string, input: Record<string, unknown>): Step => ({ cmd: "", tool: { name, input } });

test("an agent asks to publish the form it made: held for one press, and only its maker may ask", { timeout: 110_000 }, async () => {
  const w = await world();
  try {
    const made = await w.turn(w.owner, "make", [call("forms_create", { name: "Cake tasting", kind: "public", recordType: "contact" })], w.assistant);
    const formId = /frm_[a-z0-9]+/.exec(made[0]!.text)?.[0];
    assert.ok(formId, made[0]!.text);
    const asked = await w.turn(w.owner, "fields", [call("forms_fields_set", { formId, fields: [{ field: "name", mode: "ask" }] })], w.assistant);
    assert.equal(asked[0]!.ok, true, asked[0]!.text);
    const state = async () => (await w.owner.call("forms.get", { formId })).data.form.state as string;

    // another agent of the same person did not make it: refused, and nobody is asked
    const other = await w.turn(w.owner, "other", [call("forms_publish", { formId })]);
    assert.equal(other[0]!.ok, false, other[0]!.text);
    assert.equal((await w.owner.call("gate.holds.list", { states: ["held"] })).data.holds.length, 0);

    // the maker asks: the call waits at a card and the turn does not finish, so the card is what is looked at
    const chat = await w.owner.call("chat.start", { kind: "chat", agentIds: [w.assistant] });
    const threadId = chat.data.thread.threadId as string;
    await w.owner.call("threads.set_mode", { threadId, mode: "auto" });
    // their own words ask to send something in this very turn: for another send that would lift the card once, and it must not put a form on the open web unseen
    await w.owner.call("chat.post", { threadId, body: `Please send it now.\nRUN ask ${JSON.stringify([call("forms_publish", { formId })])}`, mentions: [{ kind: "agent", id: w.assistant }] });
    const hold = await waitFor(async () => {
      await w.d.hooks?.pump?.();
      const holds = (await w.owner.call("gate.holds.list", { states: ["held"] })).data.holds as Array<{ capName: string; taskId: string }>;
      return holds.find((h) => h.capName === "forms.publish") ?? null;
    }, 60_000);
    assert.equal(await state(), "draft", "nothing is public before the press");

    const yes = await w.owner.call("tasks.act", { taskId: hold.taskId, action: "approve" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    await waitFor(async () => {
      await w.d.hooks?.pump?.();
      return (await state()) === "published" ? true : null;
    }, 60_000);
  } finally {
    await w.close();
  }
});
