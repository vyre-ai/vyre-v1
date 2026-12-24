// An agent reading a chat answer aloud, on a booted daemon with the real access checker: only people who may still open the chat hear it. Stand-ins: the model and ElevenLabs.
import test from "node:test";
import assert from "node:assert/strict";
import { hostLog, stop, waitFor } from "./support/eco-live.ts";
import { join } from "./member-key-kit.ts";
import { setup, socket } from "./huddles-room.kit.ts";
import type { Frame } from "./huddles-room.kit.ts";

const audio = (f: Frame[]) => f.filter((x) => x.t === "haudio").length;

test("what an agent says aloud reaches no guest, and nobody who was removed from the chat", async () => {
  const s = await setup(async function* (input) {
    const b = input.trigger?.body ?? "";
    if (/Acme/.test(b)) yield { type: "text", text: "Acme pays 4200 dollars." };
    if (/salary/.test(b)) yield { type: "text", text: "The salary is 90 thousand." };
  });
  const { d, api, mia, noah, agent, chat } = s;
  const closers: Array<{ close(): void }> = [];
  try {
    const id = (await api(mia.token, "huddles.start", { threadId: chat })).data.huddle!.huddleId;
    assert.equal((await api(mia.token, "threads.members.add", { threadId: chat, personId: noah.personId, idempotencyKey: "m1" })).status, 200);
    const zoe = await join(d, "zoe");
    for (const [cap, input] of [["huddles.get", { threadId: chat }], ["huddles.start", { threadId: chat }]] as const)
      assert.equal((await api(zoe.token, cap, input)).status, 404, `a member who is not in the chat: ${cap}`);
    // and with no seat they can bring nobody in
    assert.notEqual((await api(zoe.token, "huddles.bring", { huddleId: id, via: "link", name: "Ed", idempotencyKey: "z1" })).status, 200);
    const nw = await socket(d, noah.token);
    const mw = await socket(d, mia.token);
    closers.push(nw, mw);
    assert.equal((await api(noah.token, "huddles.start", { threadId: chat })).status, 200);
    const link = String((await api(mia.token, "huddles.bring", { huddleId: id, via: "link", name: "Sam", idempotencyKey: "b1" })).data.link);
    const base = `${d.url}/p/huddle/${/\/p\/huddle\/([A-Za-z0-9_-]{43})/.exec(link)![1]!}`;
    assert.equal((await fetch(`${base}/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Sam" }) })).status, 200);
    const ac = new AbortController();
    closers.push({ close: () => ac.abort() });
    let guest = "";
    const stream = await fetch(`${base}/stream`, { signal: ac.signal });
    void (async () => {
      try { for await (const c of stream.body as unknown as AsyncIterable<Uint8Array>) guest += Buffer.from(c).toString(); } catch { guest += ""; }
    })();
    const ask = async (body: string, re: RegExp, key: string) => {
      await api(mia.token, "chat.post", { threadId: chat, body, mentions: [{ kind: "agent", id: agent }], idempotencyKey: key });
      const m = await s.reply(re);
      assert.deepEqual((await api(mia.token, "huddles.read_reply", { huddleId: id, messageId: m.messageId })).data, { spoke: true });
    };
    await ask("what does Acme pay us?", /4200/, "p1");
    await waitFor(async () => (audio(nw.frames) > 0 ? true : null), 10_000, () => hostLog(d).slice(-800));
    assert.equal((await api(mia.token, "threads.members.remove", { threadId: chat, personId: noah.personId, idempotencyKey: "r1" })).status, 200);
    await d.hooks?.pump?.();
    // the first answer has all arrived and played, so the floor is free and the counts stand still
    await new Promise((r) => setTimeout(r, 2000));
    const heard = audio(nw.frames);
    const before = audio(mw.frames);
    assert.equal(heard, before, "while in the chat, both heard the same");
    assert.equal((await api(noah.token, "huddles.start", { threadId: chat })).status, 404, "the removed person cannot come back");
    await ask("and the salary?", /90 thousand/, "p2");
    await waitFor(async () => (audio(mw.frames) > before ? true : null), 10_000, () => hostLog(d).slice(-800));
    assert.equal(audio(nw.frames), heard, "the removed person got no more audio");
    assert.doesNotMatch(guest, /haudio/, "the guest got none");
  } finally {
    for (const c of closers) c.close();
    await stop(d);
  }
});
