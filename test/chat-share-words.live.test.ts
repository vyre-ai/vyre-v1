// A shared message keeps its own words, in the line it left behind and in the card where it lands, also when one end is a channel; and that line names a closed channel only to who may go in (both found by tester, 24 Dec).
import test from "node:test";
import assert from "node:assert/strict";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { boot, scriptedModel, seededDir, stop } from "./support/eco-live.ts";

type Card = { title?: string; to?: string };
/** The few fields of the answers this test reads. */
type Answer = {
  channel: { mainThreadId: string };
  thread: { threadId: string };
  message: { messageId: string };
  messages?: Array<{ blocks?: Array<{ type: string; data: Card }> }>;
};

test("a shared message keeps its own words, in the line it left and in the card where it lands", async () => {
  const ownerToken = { v: "" };
  const d = await boot(seededDir(), scriptedModel(async function* () {}), {
    vault: undefined,
    session: (h: Record<string, string | undefined>) => {
      const t = String(h["authorization"] ?? "").replace(/^Bearer /, "");
      const id = t === ownerToken.v ? "usr_olivia" : t;
      return /^usr_/.test(id) ? { space: CORE_SPACE, principal: { kind: "person" as const, id }, device: "share-words" } : null;
    },
  });
  ownerToken.v = d.token;
  const ok = async (cap: string, input: unknown, who = "usr_olivia"): Promise<Answer> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: Answer } & Answer;
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(b).slice(0, 300)}`);
    return b.data ?? b;
  };
  const cards = async (threadId: string, who = "usr_olivia"): Promise<Card[]> => {
    const r = await ok("chat.messages.list", { threadId }, who);
    return (r.messages ?? []).flatMap((m) => (m.blocks ?? []).filter((b) => b.type === "link_card").map((b) => b.data));
  };
  const bad: string[] = [];
  try {
    const chan = async (n: string): Promise<string> =>
      (await ok("channels.create", { name: n, visibility: "public", idempotencyKey: `c-${n}` })).channel.mainThreadId;
    const a = await chan("zzfrom"), b = await chan("zzto");
    const dm = (await ok("chat.start", { kind: "chat", agentIds: [], personId: "usr_noah", idempotencyKey: "dm" })).thread.threadId;
    const go = async (name: string, from: string, to: string, words: string): Promise<void> => {
      const id = (await ok("chat.post", { threadId: from, body: words, idempotencyKey: `p-${name}` })).message.messageId;
      await ok("chat.share", { threadId: from, messageId: id, toThreadId: to, idempotencyKey: `s-${name}` });
      const left = (await cards(from)).at(-1), landed = (await cards(to)).at(-1);
      if (left?.title !== words) bad.push(`${name}: line left behind says ${left?.title}`);
      if (landed?.title !== words) bad.push(`${name}: card that landed says ${landed?.title}`);
    };
    await go("private chat to channel", dm, b, "We ship on Friday");
    await go("channel to private chat", a, dm, "The price is 40");
    await go("channel to channel", a, b, "Call Harbor at noon");

    const shut = (await ok("channels.create", { name: "zzsecretdeal", visibility: "invite", idempotencyKey: "c-shut" })).channel.mainThreadId;
    const word = (await ok("chat.post", { threadId: dm, body: "Lunch at one", idempotencyKey: "p-shut" })).message.messageId;
    await ok("chat.share", { threadId: dm, messageId: word, toThreadId: shut, to: "#zzsecretdeal", idempotencyKey: "s-shut" });
    const seen = JSON.stringify(await ok("chat.messages.list", { threadId: dm }, "usr_noah"));
    if (seen.includes("zzsecretdeal")) bad.push("someone outside the closed channel is sent its name");
    if ((await cards(dm, "usr_noah")).at(-1)?.to !== "a channel") bad.push("outside: the line does not say a channel");
    if ((await cards(dm)).at(-1)?.to !== "#zzsecretdeal") bad.push("who may go in is not told where it went");
    assert.deepEqual(bad, []);
  } finally {
    await stop(d);
  }
});
