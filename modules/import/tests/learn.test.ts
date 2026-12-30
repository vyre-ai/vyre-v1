// sessions.learn: what the person's own AI is shown, what comes back, and what Vyre counts by itself.
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness, NOW } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { sessionsDelete, sessionsImport } from "../handlers/sessions.ts";
import { sessionsLearn, sessionsOldWork, sessionsSettleWork } from "../handlers/learn.ts";

const DAY = 86_400_000;
interface Chat {
  id: string;
  daysAgo: number;
  says: string[];
  root?: string;
}
const bring = async (h: Harness, chats: Chat[]): Promise<string[]> => {
  const ids: string[] = [];
  for (const c of chats) {
    const at = NOW - c.daysAgo * DAY;
    const out = (await sessionsImport(h.ctx, {
      provider: "claude_code",
      sourceKey: `claude_code:${c.id}`,
      consent: { previewedAt: NOW, confirmedAt: NOW },
      sessions: [
        {
          sourceSessionId: c.id,
          startedAt: at,
          ...(c.root ? { repo: { root: c.root } } : {}),
          messages: c.says.flatMap((text, i) => [
            { sourceMessageId: `u${i}`, role: "user", text, at: at + i * 2 },
            { sourceMessageId: `a${i}`, role: "assistant", text: `ANSWER ${i}`, at: at + i * 2 + 1 },
          ]),
        },
      ],
    })) as { sessions: { conversationId: string }[] };
    ids.push(out.sessions[0]!.conversationId);
  }
  return ids;
};
const account = (ref: string, kind: string, usable = true, models: [string, string][] = [["mid", "standard"], ["small", "cheap"]]) => ({
  ref,
  kind,
  usable,
  models: models.map(([id, tier]) => ({ id, tier, allowed: true, available: "ok" })),
});
const ANSWER = {
  about: ["You run {a design studio}."],
  work: [
    { name: "Autumn catalogue", ids: [0, 2], done: "The catalogue is printed", next: "Choose the cover" },
    { name: "Website move", ids: [1], done: "The old site is off", next: null },
  ],
  offer: null as null | { work: string; next: string },
};
const ai = (h: Harness, answer: unknown = ANSWER, accounts: unknown[] = [account("acc_1", "subscription")]): void => {
  h.world.handlers["engine.models_catalog"] = () => ({ accounts });
  h.world.handlers["engine.complete"] = () => ({
    text: typeof answer === "string" ? answer : `Here it is:\n${JSON.stringify(answer)}`,
    tokensIn: 1,
    tokensOut: 1,
  });
};
const THREE: Chat[] = [
  { id: "one", daysAgo: 1, says: ["Lay out the autumn catalogue"] },
  { id: "two", daysAgo: 9, says: ["Move the website"] },
  { id: "three", daysAgo: 12, says: ["Pick paper for the catalogue"] },
];
interface Learned {
  about: string[];
  work: { name: string; done?: string; next?: string; last: number; quiet: boolean; chats: { conversationId: string; at: number; provider: string; say: string }[] }[];
  offer?: { work: string; next: string };
  read: number;
  total: number;
}
const learn = async (h: Harness): Promise<Learned> => (await sessionsLearn(h.ctx, {})) as Learned;

test("the AI names and groups; the dates, the chats and the counts are Vyre's own", async () => {
  const h = harness();
  const ids = await bring(h, THREE);
  ai(h);
  const k = await learn(h);
  assert.deepEqual([k.read, k.total, k.about], [3, 3, ["You run {a design studio}."]]);
  assert.deepEqual(k.work.map((w) => [w.name, w.next, w.quiet]), [["Autumn catalogue", "Choose the cover", false], ["Website move", undefined, true]]);
  assert.equal(k.work[0]!.last, NOW - DAY + 1);
  assert.deepEqual(k.work[0]!.chats.map((c) => [c.conversationId, c.provider, c.say]), [
    [ids[0], "claude_code", "Lay out the autumn catalogue"],
    [ids[2], "claude_code", "Pick paper for the catalogue"],
  ]);
});

test("only how the newest 80 chats began is sent: no answers, no later messages, no keys", async () => {
  const h = harness();
  const many = Array.from({ length: 83 }, (_, i) => ({ id: `c${i}`, daysAgo: i, says: [`CHAT${i}END`, "second", "third", "FOURTH"] }));
  many[0]!.says[0] = `CHAT0END password=hunter2xyz ${"long ".repeat(100)}TAIL`;
  await bring(h, many);
  ai(h);
  const k = await learn(h);
  assert.deepEqual([k.read, k.total], [80, 83]);
  const sent = JSON.stringify(h.only("engine.complete")[0]!.input);
  assert.match(sent, /CHAT79END/);
  for (const no of ["CHAT80END", "ANSWER", "FOURTH", "hunter2xyz", "TAIL"]) assert.ok(!sent.includes(no), no);
});

test("asked again with the same chats, the kept answer comes back and the AI is not asked", async () => {
  const h = harness();
  await bring(h, THREE);
  ai(h);
  const a = await learn(h);
  assert.deepEqual(await learn(h), a);
  assert.equal(h.only("engine.complete").length, 1);
  await bring(h, [{ id: "four", daysAgo: 0, says: ["New"] }]);
  await learn(h);
  assert.equal(h.only("engine.complete").length, 2);
});

test("two readings at the same moment ask the AI once; after one that failed it can be asked again", async () => {
  const h = harness();
  await bring(h, THREE);
  ai(h);
  const [a, b] = await Promise.all([learn(h), learn(h)]);
  assert.deepEqual(a, b);
  assert.equal(h.only("engine.complete").length, 1);
  const g = harness();
  await bring(g, THREE);
  ai(g, "no idea");
  const both = await Promise.allSettled([learn(g), learn(g)]);
  assert.deepEqual(both.map((r) => r.status), ["rejected", "rejected"]);
  assert.equal(g.only("engine.complete").length, 1);
  ai(g);
  assert.equal((await learn(g)).work.length, 2);
});

test("deleting a chat drops what was learned from it", async () => {
  const h = harness();
  const ids = await bring(h, THREE);
  ai(h);
  await learn(h);
  assert.equal(h.rows("SELECT * FROM import_learned").length, 1);
  await sessionsDelete(h.ctx, { conversationId: ids[0] });
  assert.deepEqual(h.rows("SELECT * FROM import_learned"), []);
});

test("nobody gets what was learned about somebody else", async () => {
  const h = harness();
  await bring(h, THREE);
  ai(h);
  await learn(h);
  const other = (await sessionsLearn(h.as({ kind: "person", id: "usr_maya" }), {})) as Learned;
  assert.deepEqual(other, { about: [], work: [], read: 0, total: 0 });
});

test("a subscription is used before a key, with its middle model; an account that can not run is left alone", async () => {
  const h = harness();
  await bring(h, THREE);
  ai(h, ANSWER, [account("acc_off", "subscription", false), account("acc_key", "api_key"), account("acc_sub", "subscription", true, [["big", "strong"], ["small", "cheap"], ["mid", "standard"]])]);
  await learn(h);
  const { accountRef, model, chats } = h.only("engine.complete")[0]!.input;
  assert.deepEqual([accountRef, model, chats], ["acc_sub", "mid", []]);
});

test("no chats: nothing is asked. No account: it says so. Another Space: refused", async () => {
  const h = harness();
  ai(h, ANSWER, []);
  assert.deepEqual(await learn(h), { about: [], work: [], read: 0, total: 0 });
  assert.equal(h.only("engine.complete").length, 0);
  await bring(h, THREE);
  await assert.rejects(learn(h), (e) => codeOf(e) === "validation.precondition_failed");
  h.world.handlers["spaces.matrix"] = () => ({ kind: "company" });
  await assert.rejects(learn(h), (e) => codeOf(e) === "validation.precondition_failed");
});

test("an answer that is no use is an error and is not kept; paused AI says that it is paused", async () => {
  const h = harness();
  await bring(h, THREE);
  for (const bad of ["Sorry, no.", "{broken", { about: [], work: [] }, { about: "x", work: [{ name: "Ghost", ids: [99, -1, "0"] }] }]) {
    ai(h, bad);
    await assert.rejects(learn(h), (e) => codeOf(e) === "provider.unavailable", JSON.stringify(bad));
  }
  h.world.handlers["engine.complete"] = () => {
    throw Object.assign(new Error("paused"), { error: { code: "permission.limit", message: "paused", details: { reason: "spend_paused" } } });
  };
  await assert.rejects(learn(h), (e) => codeOf(e) === "permission.limit");
  ai(h);
  assert.equal((await learn(h)).work.length, 2);
});

test("a missing license is said as that, not as trouble with the AI account", async () => {
  const h = harness();
  await bring(h, THREE);
  ai(h);
  h.world.handlers["engine.complete"] = () => {
    throw Object.assign(new Error("no license"), { error: { code: "permission.license_required", message: "no license" } });
  };
  await assert.rejects(learn(h), (e) => codeOf(e) === "permission.license_required");
});

test("the offer is only for work that is there and has gone quiet", async () => {
  for (const [work, want] of [["Website move", true], ["Autumn catalogue", false], ["Something else", false]] as const) {
    const h = harness();
    await bring(h, THREE);
    ai(h, { ...ANSWER, offer: { work, next: "Point the address at the new site" } });
    assert.equal((await learn(h)).offer !== undefined, want, work);
  }
});

interface Old { work: { name: string; done?: string; next?: string; last: number; quiet: boolean; chats: { conversationId: string }[] }[] }
const old = async (h: Harness): Promise<Old> => (await sessionsOldWork(h.ctx, {})) as Old;
const names = async (h: Harness): Promise<string[]> => (await old(h)).work.map((w) => w.name);
const settle = (h: Harness, conversationIds: string[]): Promise<unknown> => sessionsSettleWork(h.ctx, { conversationIds });

test("old work for Home is what was understood once: it never asks the AI, also not when newer chats came in", async () => {
  const h = harness();
  const ids = await bring(h, THREE);
  ai(h);
  assert.deepEqual(await old(h), { work: [] });
  assert.equal(h.only("engine.complete").length, 0);
  await learn(h);
  await bring(h, [{ id: "four", daysAgo: 0, says: ["New"] }]);
  const { work } = await old(h);
  assert.deepEqual(work.map((w) => [w.name, w.next, w.quiet, w.last]), [["Autumn catalogue", "Choose the cover", false, NOW - DAY + 1], ["Website move", undefined, true, NOW - 9 * DAY + 1]]);
  assert.deepEqual(work[0]!.chats.map((c) => c.conversationId), [ids[0], ids[2]]);
  assert.equal(h.only("engine.complete").length, 1);
});

test("work you went on with is as new as what you last wrote there, not only as its old chats", async () => {
  const h = harness();
  const ids = await bring(h, THREE);
  ai(h);
  await learn(h);
  const went = (threadId: string, conversationId: string): void => void h.db.run("UPDATE import_conversation SET continuedThreadId = ? WHERE conversationId = ?", threadId, conversationId);
  went("thr_web", ids[1]!);
  const said = { thr_web: { replyCount: 1, lastMessageAt: NOW } };
  h.world.handlers["threads.get"] = (i) => ({ thread: said[i.threadId as "thr_web"] });
  const web = async () => (await old(h)).work.find((w) => w.name === "Website move")!;
  // only opened: the one message there is the old chat itself
  assert.deepEqual([(await web()).quiet, (await web()).last], [true, NOW - 9 * DAY + 1]);
  said.thr_web.replyCount = 2;
  assert.deepEqual([(await web()).quiet, (await web()).last], [false, NOW]);
  // the new chat was deleted: the old dates still hold
  h.world.handlers["threads.get"] = () => {
    throw Object.assign(new Error("gone"), { error: { code: "validation.not_found", message: "gone" } });
  };
  assert.equal((await web()).last, NOW - 9 * DAY + 1);
});

test("work that was settled stays away, also when the AI reads again and gives it another name", async () => {
  const h = harness();
  const ids = await bring(h, THREE);
  ai(h);
  await learn(h);
  await settle(h, [ids[1]!]);
  await settle(h, [ids[1]!]);
  assert.deepEqual(await names(h), ["Autumn catalogue"]);
  await bring(h, [{ id: "four", daysAgo: 0, says: ["New"] }]);
  ai(h, { ...ANSWER, work: [{ name: "New address", ids: [2] }, { name: "Catalogue", ids: [1, 3] }] });
  await learn(h);
  assert.deepEqual(await names(h), ["Catalogue"]);
});

test("a chat that belongs to somebody else can not be settled, and nobody sees another person\x27s old work", async () => {
  const h = harness();
  const ids = await bring(h, THREE);
  ai(h);
  await learn(h);
  const maya = h.as({ kind: "person", id: "usr_maya" });
  await assert.rejects(sessionsSettleWork(maya, { conversationIds: [ids[0]] }), (e) => codeOf(e) === "validation.not_found");
  assert.deepEqual(await sessionsOldWork(maya, {}), { work: [] });
  assert.equal((await names(h)).length, 2);
});

test("in a company Space Home has no old work and no error, and nothing can be settled there", async () => {
  const h = harness();
  const ids = await bring(h, THREE);
  ai(h);
  await learn(h);
  h.world.handlers["spaces.matrix"] = () => ({ kind: "company" });
  assert.deepEqual(await old(h), { work: [] });
  await assert.rejects(settle(h, [ids[0]!]), (e) => codeOf(e) === "validation.precondition_failed");
});

test("deleting a settled chat forgets that it was settled", async () => {
  const h = harness();
  const ids = await bring(h, THREE);
  await settle(h, [ids[0]!, ids[1]!]);
  await sessionsDelete(h.ctx, { conversationId: ids[0] });
  assert.deepEqual(h.rows("SELECT conversationId FROM import_settled"), [{ conversationId: ids[1] }]);
});
