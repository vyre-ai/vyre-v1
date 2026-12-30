// One matter, one agent (ticket 630): what the door asks the store. Who counts as the writer, who counts as one person, what an email really is, and who is told a name.
import test from "node:test";
import assert from "node:assert/strict";
import { createMatterHook } from "../src/daemon/matter-hook.ts";
import type { CtxSeed } from "../src/invoke.ts";

type Take = { people: string[][]; subjects: string[]; agentId: string; person?: string };

function rig(answer: Record<string, unknown> = { result: "ok", attempt: "a" }, sees = true) {
  const asked: { cap: string; input: unknown }[] = [];
  const hook = createMatterHook({
    call: async (cap, input) => {
      asked.push({ cap, input });
      if (cap === "contacts.resolve") return { sure: [{ recordId: "rec_ana" }] };
      if (cap === "mail.matter") return { to: ["draft@example.com"], subjects: ["from the draft"] };
      return answer;
    },
    callAs: async () => (sees ? { agent: { name: "Scout" } } : Promise.reject(new Error("not yours to see"))),
  });
  const taken = () => asked.find((a) => a.cap === "gate.matter.take")?.input as Take | undefined;
  return { hook, asked, taken };
}
const seed = (over: Record<string, unknown>): CtxSeed => ({ principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_olivia", ...over }) as unknown as CtxSeed;
const text = { to: "+14155550100", body: "hi" };

test("the agent behind the call counts: itself, the one it runs for, the one that filled an automation's step", async () => {
  for (const [who, over] of [
    ["agt_a", {}],
    ["agt_helper", { principal: { kind: "person", id: "usr_olivia" }, forAgent: "agt_helper" }],
    ["agt_step", { principal: { kind: "automation", id: "aut_1" }, step: { chosen: { agentId: "agt_step" } } }],
  ] as const) {
    const r = rig();
    await r.hook.take("telephony.send_sms", text, seed(over), { depth: 0 });
    assert.equal(r.taken()?.agentId, who);
  }
  const person = rig();
  assert.equal(await person.hook.take("telephony.send_sms", text, seed({ principal: { kind: "person", id: "usr_olivia" } }), { depth: 0 }), null);
});

test("an address and the contact it belongs to are one person", async () => {
  const r = rig();
  await r.hook.take("telephony.send_sms", text, seed({}), { depth: 0 });
  assert.deepEqual(r.taken()?.people, [["14155550100", "rec_ana"]]);
});

test("an email is taken on what will really go out", async () => {
  const r = rig();
  await r.hook.take("mail.send", { draftId: "x" }, seed({}), { depth: 0 });
  assert.deepEqual([r.taken()?.people[0]?.[0], r.taken()?.subjects], ["draft@example.com", ["from the draft"]]);
});

test("a send straight through a provider is held at the top, and not again inside another send", async () => {
  for (const cap of ["google.gmail.send_message", "mailgun.send_email", "twilio.sms.send"]) {
    const top = rig();
    await top.hook.take(cap, { to: "ana@example.com" }, seed({}), { depth: 0 });
    assert.ok(top.taken(), cap);
    const inside = rig();
    assert.equal(await inside.hook.take(cap, { to: "ana@example.com" }, seed({}), { depth: 1 }), null);
  }
});

test("the other agent is named only to a person who may see it", async () => {
  const answer = { result: "taken", agentId: "agt_b", address: "14155550100" };
  const seen = await rig(answer, true).hook.take("telephony.send_sms", text, seed({}), { depth: 0 });
  assert.equal(seen?.words, "Scout is already writing to +14155550100 about this.");
  const hidden = await rig(answer, false).hook.take("telephony.send_sms", text, seed({}), { depth: 0 });
  assert.equal(hidden?.words, "Someone else here is already writing to +14155550100 about this.");
});
