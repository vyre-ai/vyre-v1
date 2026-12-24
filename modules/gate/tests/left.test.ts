// What agents left undone under Never ask (design part 28): one list per person. The same thing ten times is one line, a line leaves when it is cleared or done after all, and it never keeps what the agent
// wanted to send.
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness } from "../fixtures/db.ts";
import { alice, as, bob, bot, bot2 } from "../fixtures/seed.ts";
import { consumers, hostCalls, periodic } from "../impl.ts";

type Line = { id: string; agentId: string; threadId: string; what: string; words?: string; why?: string; times: number; at: number; fromOutside: boolean; messageId?: string };
const T = "thr_a";
const server = as(alice, { origin: "gate", depth: 0 });
const press = as(alice, { origin: "user", depth: 0 });
const mail = { to: [{ address: "client@example.com" }], subject: "Retainer", body: "The retainer is 4000." };
type Over = Record<string, unknown>;
const refused = (over: Over = {}): Over => ({
  what: "refused", person: alice.id, agentId: bot.id, threads: [T], capName: "mail.send", act: "send", input: mail, ...over,
});
const rig = (view: (who: string, thread: string | null) => boolean = () => true) =>
  harness({ authorize: (who, _a, r) => r.type === "thread" && view(who.id, r.id) });
type H = ReturnType<typeof harness>;
const lines = async (h: H, who = press): Promise<Line[]> => (await h.call("gate.left.list", {}, who)).lines as Line[];
const stored = (h: H): string => JSON.stringify(h.db.all("SELECT * FROM gate_left"));

test("a refused step is one line: who, what, why not and where; the same step again only counts", async () => {
  const h = rig();
  await h.call("gate.left.add", refused(), server);
  h.advance(5000);
  await h.call("gate.left.add", refused({ input: { ...mail, idempotencyKey: "again", body: "Said in other words." } }), server);
  const [one, ...rest] = await lines(h);
  assert.equal(rest.length, 0);
  assert.deepEqual([one!.agentId, one!.threadId, one!.what, one!.times, one!.at, one!.fromOutside], [bot.id, T, "refused", 2, h.now(), false]);
  assert.match(one!.words ?? "", /client@example\.com/);
  assert.match(one!.why ?? "", /yes/i);
  await h.call("gate.left.add", refused({ input: { ...mail, to: [{ address: "other@example.com" }] } }), server);
  await h.call("gate.left.add", refused({ agentId: bot2.id }), server);
  assert.equal((await lines(h)).length, 3, "another address and another agent are other lines");
});

test("a step that names nobody is told apart by what it holds", async () => {
  const h = rig();
  const set = (value: number): Over => refused({ capName: "settings.set_space", act: "authority", input: { key: "x.y", value } });
  for (const v of [1, 1, 2]) await h.call("gate.left.add", set(v), server);
  assert.deepEqual((await lines(h)).map((l) => l.times).sort(), [1, 2]);
});

test("the list never keeps what the agent wanted to send, and a secret never reaches a line", async () => {
  const h = rig();
  await h.call("gate.left.add", refused(), server);
  const key = "sk_live_" + "4eC39HqLyjWDarjtT1zdp7dc";
  await h.call("gate.left.add", refused({ capName: "terminal.run", act: "approve", input: { command: `curl -H 'x: ${key}' https://a.example`, token: "hunter22" } }), server);
  await h.call("gate.left.add", refused({ capName: "terminal.run", act: "approve", input: { command: `echo ${key}` } }), server);
  assert.doesNotMatch(stored(h), /4000|Retainer|4eC39|hunter22/);
  assert.doesNotMatch(JSON.stringify(await lines(h)), /4000|4eC39|hunter22/);
});

test("words from outside are marked on the line, and signs that hide text are written out", async () => {
  const h = rig();
  await h.call("gate.taint.mark", { threads: [T], source: "mail.get" }, server);
  await h.call("gate.left.add", refused({ threads: ["thr_helper", T], input: { ...mail, to: [{ address: "a\u202e@example.com" }] } }), server);
  const [l] = await lines(h);
  assert.equal(l!.threadId, "thr_helper");
  assert.equal(l!.fromOutside, true, "the chat above the helper read them");
  assert.doesNotMatch(l!.words ?? "", /\u202e/);
});

test("a question kept for later shows its words from the chat, and only the chat keeps them", async () => {
  const h = rig();
  h.callee("chat.message.get", (i) => ({ message: { body: `A question for later. I decide this myself for now:\n\nWhich court? ${i.messageId}` } }));
  const agent = as(bot, { actingFor: alice.id, depth: 1 });
  for (const m of ["msg_1", "msg_2"])
    await h.call("gate.left.add", { what: "answer", threads: [T], messageId: m, input: "Which court?" }, agent);
  const [l, ...rest] = await lines(h);
  assert.equal(rest.length, 0, "the same question twice is one line");
  assert.deepEqual([l!.times, l!.messageId, l!.words, l!.agentId], [2, "msg_2", "Which court? msg_2", bot.id]);
  assert.doesNotMatch(stored(h), /court/);
  h.callee("chat.message.get", () => { throw new Error("gone"); });
  assert.equal((await lines(h))[0]!.words, undefined, "the message is gone: the line has no words of it");
});

test("everybody sees only their own, and not from a chat they were taken out of", async () => {
  let inChat = true;
  const h = rig(() => inChat);
  await h.call("gate.left.add", refused(), server);
  assert.equal((await lines(h, as(bob, { origin: "user", depth: 0 }))).length, 0);
  assert.equal((await lines(h)).length, 1);
  inChat = false;
  assert.equal((await lines(h)).length, 0);
});

test("only the server writes a refused step; an agent keeps only its own questions, for the person it acts for", async () => {
  const h = rig();
  const no = (e: unknown): boolean => codeOf(e) === "permission.role_lacks_permission";
  const q = { what: "answer", threads: [T], messageId: "msg_1", input: "Which?" };
  await assert.rejects(h.call("gate.left.add", refused(), as(bot, { actingFor: alice.id, depth: 1 })), no, "an agent's own refused line");
  await assert.rejects(h.call("gate.left.add", q, as(bot, { actingFor: alice.id, depth: 0 })), no, "called by the agent itself");
  await assert.rejects(h.call("gate.left.add", q, as(bot, { actingFor: alice.id, depth: 1, forwarded: true })), no, "passed on in its name");
  await assert.rejects(h.call("gate.left.add", { ...q, person: bob.id }, as(bot, { actingFor: alice.id, depth: 1 })), no, "for somebody else");
  await assert.rejects(h.call("gate.left.add", refused(), press), no, "a person");
  await assert.rejects(h.call("gate.left.done", refused(), as(bot, { actingFor: alice.id, depth: 1 })), no, "done, by an agent");
  await assert.rejects(h.call("gate.left.list", {}, as(bot, { actingFor: alice.id, depth: 0 })), no, "an agent reads it");
  assert.equal(h.db.all("SELECT id FROM gate_left").length, 0);
});

test("a line leaves when the thing was done after all, by whichever agent, and nothing else leaves with it", async () => {
  const h = rig();
  await h.call("gate.left.add", refused(), server);
  await h.call("gate.left.add", refused({ input: { ...mail, to: [{ address: "other@example.com" }] } }), server);
  const done = (over: Over) => h.call("gate.left.done", { person: alice.id, threads: [T], capName: "mail.send", input: mail, ...over }, server);
  await done({ capName: "mail.draft" });
  await done({ threads: ["thr_other"] });
  await done({ person: bob.id });
  assert.equal((await lines(h)).length, 2);
  await done({});
  assert.deepEqual((await lines(h)).map((l) => /other@/.test(l.words ?? "")), [true]);
});

test("a person clears their own lines with their own press; an agent or somebody else cannot", async () => {
  const h = rig();
  await h.call("gate.left.add", refused(), server);
  const ids = (await lines(h)).map((l) => l.id);
  await h.call("gate.left.clear", { ids }, as(bob, { origin: "user", depth: 0 }));
  assert.equal((await lines(h)).length, 1, "bob's press takes nothing of alice");
  for (const who of [as(bot, { actingFor: alice.id, depth: 0 }), as(alice, { origin: "mcp", depth: 0 })])
    await assert.rejects(h.call("gate.left.clear", { ids }, who), (e) => codeOf(e) === "permission.role_lacks_permission");
  assert.deepEqual(await h.call("gate.left.clear", { ids }, press), { cleared: 1 });
  assert.equal((await lines(h)).length, 0);
});

test("a hundred addresses in one chat do not make a hundred lines, and pages add up", async () => {
  const h = rig();
  for (let i = 0; i < 100; i++) {
    h.advance(1);
    await h.call("gate.left.add", refused({ input: { ...mail, to: [{ address: `p${i}@example.com` }] } }), server);
  }
  const all = await lines(h);
  assert.equal(all.length, 21);
  assert.equal(all.reduce((n, l) => n + l.times, 0), 100);
  assert.equal(all.filter((l) => l.times === 80).length, 1, "the rest is one line with its number");
  const got: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await h.call("gate.left.list", { limit: 8, ...(cursor ? { cursor } : {}) }, press);
    got.push(...r.lines.map((l: Line) => l.id));
    cursor = r.next;
  } while (cursor);
  assert.deepEqual(got, all.map((l) => l.id));
});

test("a line goes after 30 days, with its agent, and with its person", async () => {
  const h = rig();
  const count = (): number => h.db.all("SELECT id FROM gate_left").length;
  await h.call("gate.left.add", refused(), server);
  h.advance(31 * 86_400_000);
  assert.equal((await lines(h)).length, 0);
  await periodic["gate.stale_holds"].run(h.ctxFor(null, server));
  assert.equal(count(), 0);
  await h.call("gate.left.add", refused(), server);
  hostCalls["gate.erase_agent"](h.ctxFor(null, server) as never, { agentId: bot.id } as never);
  assert.equal(count(), 0);
  await h.call("gate.left.add", refused(), server);
  await consumers["gate.member_removed"].run(h.ctxFor(null, server), { payload: { personId: alice.id } });
  assert.equal(count(), 0);
});
