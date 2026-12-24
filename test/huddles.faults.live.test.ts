// What the room does when things go wrong, on a booted daemon: a failed reading, an agent removed from the chat, and notes however the huddle ends. Stand-ins: the model and ElevenLabs.
import test from "node:test";
import assert from "node:assert/strict";
import { hostLog, stop, waitFor } from "./support/eco-live.ts";
import { setup, voice } from "./huddles-room.kit.ts";

test("a failed reading is read on the next ask, a removed agent is gone, and notes are asked for when a guest leaves last", async () => {
  const s = await setup(async function* (input) {
    if (/Acme/.test(input.trigger?.body ?? "")) yield { type: "text", text: "Acme pays 4200 dollars." };
  });
  const { d, api, mia, agent, chat, msgs } = s;
  try {
    const id = (await api(mia.token, "huddles.start", { threadId: chat })).data.huddle!.huddleId;
    const link = String((await api(mia.token, "huddles.bring", { huddleId: id, via: "link", name: "Sam", idempotencyKey: "b1" })).data.link);
    const base = `${d.url}/p/huddle/${/\/p\/huddle\/([A-Za-z0-9_-]{43})/.exec(link)![1]!}`;
    const guest = (op: string, body: object) => fetch(`${base}/${op}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await guest("join", { name: "Sam" })).status, 200);
    assert.equal((await api(mia.token, "huddles.heard", { huddleId: id, text: "Dex, what does Acme pay us?", idempotencyKey: "h1" })).status, 200);
    const m = await s.reply(/4200/);
    const read = () => api(mia.token, "huddles.read_reply", { huddleId: id, messageId: m.messageId });
    voice.broken = true;
    assert.notEqual((await read()).status, 200);
    voice.broken = false;
    const again = await read();
    assert.deepEqual(again.data, { spoke: true }, JSON.stringify(again));
    assert.deepEqual(voice.spoken, ["Acme pays 4200 dollars."]);

    assert.equal((await api(mia.token, "threads.remove_agent", { threadId: chat, agentId: agent })).status, 200);
    await waitFor(async () => {
      await d.hooks?.pump?.();
      const h = (await api(mia.token, "huddles.get", { huddleId: id })).data.huddle!;
      return h.parties.find((p) => p.who === agent)?.state === "left" ? true : null;
    }, 10_000, () => hostLog(d).slice(-1500));

    assert.equal((await api(mia.token, "huddles.leave", { huddleId: id })).status, 200);
    assert.equal((await guest("leave", {})).status, 200);
    await waitFor(async () => ((await msgs()).some((x) => /Write short notes/.test(x.body ?? "")) ? true : null), 10_000, () => hostLog(d).slice(-1500));
  } finally {
    voice.broken = false;
    await stop(d);
  }
});

test("an agent of the chat is brought back into a running huddle, and a suspended person loses their seat", async () => {
  const s = await setup(async function* () {});
  const { d, api, mia, noah, agent, chat } = s;
  try {
    const id = (await api(mia.token, "huddles.start", { threadId: chat })).data.huddle!.huddleId;
    const state = async (who: string) => (await api(mia.token, "huddles.get", { huddleId: id })).data.huddle!.parties.find((p) => p.who === who)?.state;
    const gone = (who: string) => waitFor(async () => { await d.hooks?.pump?.(); return (await state(who)) === "left" ? true : null; }, 10_000, () => hostLog(d).slice(-1500));
    const bring = () => api(mia.token, "huddles.bring", { huddleId: id, via: "member", member: agent });

    assert.equal((await api(mia.token, "threads.remove_agent", { threadId: chat, agentId: agent })).status, 200);
    await gone(agent);
    assert.notEqual((await bring()).status, 200, "not in the chat, so not brought");
    assert.equal((await api(mia.token, "threads.add_agent", { threadId: chat, agentId: agent })).status, 200);
    const back = await bring();
    assert.equal(back.status, 200, JSON.stringify(back));
    assert.equal(await state(agent), "in");

    assert.equal((await api(mia.token, "threads.members.add", { threadId: chat, personId: noah.personId, idempotencyKey: "m1" })).status, 200);
    assert.equal((await api(noah.token, "huddles.start", { threadId: chat })).status, 200);
    assert.equal((await api(d.token, "members.suspend", { personId: noah.personId, idempotencyKey: "s1" })).status, 200);
    await gone(noah.personId);
  } finally {
    await stop(d);
  }
});
