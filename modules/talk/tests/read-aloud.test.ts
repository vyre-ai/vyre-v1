// Read aloud: a person hears one sentence at a time of a message they can see, paid from the Space's key and inside the month's budget.
import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../handlers/index.ts";
import { agent, person, world } from "../fixtures/harness.ts";
import type { TalkCtx } from "../projections.ts";

const reason = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return "no refusal";
  } catch (e) {
    const x = (e as { error: { code: string; details?: { reason?: string } } }).error;
    return x.details?.reason ?? x.code;
  }
};

interface Extra { body?: string; limit?: number | null; used?: number; broken?: boolean }
/** A person with a chat holding one agent message, and a Space budget. */
async function room(o: Extra = {}) {
  const w = world({ admins: ["usr_admin"] });
  await h.spaceConnect(w.as(person("usr_admin")), { provider: "elevenlabs", fields: [{ key: "api_key", value: "el_key_fake", secret: true }], idempotencyKey: "el" });
  const wrap = (ctx: TalkCtx): TalkCtx => ({
    ...ctx,
    callerCap: "talk.read_aloud",
    async call(cap: string, input: unknown) {
      if (cap === "chat.messages.list") return { messages: [{ messageId: "msg_1", author: { kind: "agent", id: "agt_otto" }, body: o.body ?? "The first thing. The **second** thing." }] };
      if (cap === "agents.list") return { agents: [{ id: "agt_otto" }] };
      if (cap === "engine.spend.limit") {
        if (o.broken) throw new Error("down");
        return { micros: o.limit ?? null };
      }
      if (cap === "engine.spend.used") return { micros: o.used ?? 0 };
      return ctx.call(cap, input);
    },
  });
  return { w, mia: wrap(w.as(person("usr_mia"))), ask: { threadId: "thr_room", messageId: "msg_1", seq: 7, part: 0 } };
}

test("a message is read a sentence at a time, without its markup, and each sentence is counted as spend", async () => {
  const { w, mia, ask } = await room();
  const first = await h.readAloud(mia, ask);
  assert.equal(first.parts, 2);
  assert.equal(first.ms, 1000);
  assert.equal(w.spoken.length, 1, "only the sentence asked for is bought");
  await h.readAloud(mia, { ...ask, part: 1 });
  assert.deepEqual(w.spoken.map((s) => s.text), ["The first thing.", "The second thing."]);
  assert.equal(w.calls.filter((c) => c.cap === "engine.spend.record_tool").length, 2);
});

test("an agent cannot have a message read, and a message that is not there buys nothing", async () => {
  const { w, mia, ask } = await room();
  assert.equal(await reason(h.readAloud(w.as(agent("agt_otto")), ask)), "permission.no_grant");
  assert.equal(await reason(h.readAloud(mia, { ...ask, messageId: "msg_gone" })), "no_message");
  assert.equal(await reason(h.readAloud(mia, { ...ask, part: 9 })), "validation.bad_input");
  assert.equal(w.spoken.length, 0);
});

test("over the month's budget, or with a budget that cannot be read, nothing is bought", async () => {
  const over = await room({ limit: 100, used: 90 });
  assert.equal(await reason(h.readAloud(over.mia, over.ask)), "over_budget");
  const broken = await room({ broken: true });
  assert.equal(await reason(h.readAloud(broken.mia, broken.ask)), "budget_unreadable");
  assert.equal(over.w.spoken.length + broken.w.spoken.length, 0);
});

test("a very long message is read only so far, and says it was cut", async () => {
  const { mia, ask } = await room({ body: "A sentence of some length here. ".repeat(400) });
  const out = await h.readAloud(mia, ask);
  assert.equal(out.cut, true);
  assert.ok(out.parts * "A sentence of some length here.".length <= h.READ_ALOUD_MAX_CHARS);
});

test("one person has a limit for the day, budget or no budget, and it starts over the next day", async () => {
  const long = "A sentence of some length here, to fill the day quickly and surely, again and again and again. ";
  const { w, mia, ask } = await room({ body: long });
  const size = long.trim().length;
  const fits = Math.floor(h.READ_ALOUD_DAY_CHARS / size);
  for (let i = 0; i < fits; i++) await h.readAloud(mia, ask);
  assert.equal(await reason(h.readAloud(mia, ask)), "daily_limit");
  assert.equal(w.spoken.length, fits, "the refused press bought nothing");
  const tomorrow: TalkCtx = { ...mia, now: () => mia.now() + 24 * 3_600_000 };
  assert.equal((await h.readAloud(tomorrow, ask)).part, 0);
});

test("a sentence the voice service did not make does not count against the day", async () => {
  const { w, mia, ask } = await room();
  w.answers.speak = new Error("down");
  await assert.rejects(h.readAloud(mia, ask));
  const row = w.db.rows.get("talk_read")!.values().next().value;
  assert.equal(row?.["characters"], 0);
});
