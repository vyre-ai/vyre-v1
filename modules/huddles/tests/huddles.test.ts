// Huddles with a fake client: the room (who is in, muted, speaking), the floor rules, the guest that is brought from outside, and the gate. No microphone, no provider, no network.
import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../handlers/index.ts";
import { createGateHook, registry } from "../../../testkit/src/sim/seams.ts";
import { agentSeed, OWNER } from "../../../testkit/src/sim/door.ts";
import { DANA, LEO, MAYA, OTTO, SCOUT, THREAD, conformErrors, contractErrors, failure, harness } from "../fixtures/harness.ts";

type Huddle = { huddleId: string; state: string; floor?: string; endReason?: string; parties: Array<Record<string, unknown>> };
const view = (r: { huddle: unknown }): Huddle => r.huddle as Huddle;
const party = (hd: Huddle, who: string): Record<string, unknown> | undefined => hd.parties.find((p) => p["who"] === who);

async function open(w = harness()) {
  const r = await h.start(w.person(DANA), { threadId: THREAD });
  return { w, id: view(r).huddleId };
}

test("start: the caller and the thread's agents that are not quiet are in; a second start joins the same room", async () => {
  const w = harness();
  const a = await h.start(w.person(DANA), { threadId: THREAD });
  assert.equal(a.created, true);
  const hd = view(a);
  assert.equal(hd.state, "live");
  assert.deepEqual(hd.parties.map((p) => [p["who"], p["kind"], p["state"]]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))), [
    [OTTO, "agent", "in"],
    [DANA, "person", "in"],
  ]);
  assert.equal(party(hd, SCOUT), undefined, "a quiet agent is not brought into the voice");
  const b = await h.start(w.person(MAYA), { threadId: THREAD });
  assert.equal(b.created, false);
  assert.equal(view(b).huddleId, hd.huddleId);
  assert.equal(party(view(b), MAYA)!["state"], "in");
  assert.deepEqual(w.names(), ["huddle.started", "huddle.joined", "huddle.joined", "huddle.joined"]);
});

test("start: named agents replace the thread's, and an agent that is not in the chat is refused", async () => {
  const w = harness({ readers: [DANA, OTTO], agents: [{ agentId: OTTO }] });
  assert.equal(await failure(() => h.start(w.person(DANA), { threadId: THREAD, agentIds: [SCOUT] })), "validation.precondition_failed:no_access");
  assert.equal(w.rows(`SELECT "id" FROM "huddles_huddle"`).length, 0, "a refusal leaves no half-made room");
  const ok = await h.start(w.person(DANA), { threadId: THREAD, agentIds: [OTTO] });
  assert.ok(party(view(ok), OTTO));
});

test("an agent may open the huddle; it is a party like a person", async () => {
  const w = harness();
  const r = await h.start(w.agent(OTTO), { threadId: THREAD });
  assert.equal(party(view(r), OTTO)!["kind"], "agent");
});

test("bring: a member who can read the thread is in at once; one who cannot is refused", async () => {
  const { w, id } = await open(harness({ readers: [DANA, MAYA, OTTO] }));
  const r = await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  assert.equal(party(view(r), MAYA)!["state"], "in");
  assert.equal(party(view(r), MAYA)!["broughtBy"], DANA);
  assert.equal(await failure(() => h.bring(w.person(DANA), { huddleId: id, via: "member", member: LEO })), "permission.no_grant:no_access");
  assert.equal(await failure(() => h.bring(w.person(DANA), { huddleId: id, via: "member" })), "validation.precondition_failed:no_member");
});

test("bring: an outside guest is invited, not in; the contact is never in an event or in what the caller reads back", async () => {
  const { w, id } = await open();
  w.clear();
  const r = await h.bring(w.person(DANA), { huddleId: id, via: "phone", name: "Sam", contact: "+1 650 555 0100" });
  const guest = view(r).parties.find((p) => p["kind"] === "outside")!;
  assert.equal(guest["state"], "invited");
  assert.equal(guest["name"], "Sam");
  // the whole number, with or without spaces: three digits alone turn up in a random id
  const number = /650\s*555\s*0100/;
  assert.doesNotMatch(JSON.stringify(r), number, "no contact value in the answer");
  assert.doesNotMatch(JSON.stringify(w.emitted), number, "no contact value in any event");
  assert.deepEqual(w.names(), ["huddle.invited"]);
  assert.equal(w.rows('SELECT "contact" FROM "huddles_party" WHERE "kind" = ?', "outside")[0]!["contact"], "+1 650 555 0100");
  // the same guest again, once the wait is over, is the same seat
  w.advance(11 * 60_000);
  await h.bring(w.person(DANA), { huddleId: id, via: "phone", contact: "+1 650 555 0100" });
  assert.equal(w.named("huddle.invited").length, 1);
  assert.equal(await failure(() => h.bring(w.person(DANA), { huddleId: id, via: "email" })), "validation.precondition_failed:no_contact");
});

test("bring: only someone in the huddle may bring", async () => {
  const { w, id } = await open();
  assert.equal(await failure(() => h.bring(w.person(MAYA), { huddleId: id, via: "member", member: LEO })), "validation.precondition_failed:not_in");
});

test("mute: yourself only; a speaking person who mutes is cut and the floor goes", async () => {
  const { w, id } = await open();
  await h.speaking(w.person(DANA), { huddleId: id, on: true });
  w.clear();
  const r = await h.mute(w.person(DANA), { huddleId: id, on: true });
  assert.equal(party(view(r), DANA)!["muted"], true);
  assert.equal(party(view(r), DANA)!["speaking"], false);
  assert.equal(view(r).floor, undefined);
  assert.deepEqual(w.names(), ["huddle.speaking", "huddle.muted"]);
  assert.equal(await failure(() => h.speaking(w.person(DANA), { huddleId: id, on: true })), "validation.precondition_failed:muted");
  await h.mute(w.person(DANA), { huddleId: id, on: false });
  assert.equal(party(view(await h.speaking(w.person(DANA), { huddleId: id, on: true })), DANA)!["speaking"], true);
});

test("an agent in the huddle speaks through the same room, and is muted like anyone", async () => {
  const { w, id } = await open();
  await h.mute(w.agent(OTTO), { huddleId: id, on: true });
  assert.equal(await failure(() => h.speaking(w.agent(OTTO), { huddleId: id, on: true })), "validation.precondition_failed:muted");
  await h.mute(w.agent(OTTO), { huddleId: id, on: false });
  const r = view(await h.speaking(w.agent(OTTO), { huddleId: id, on: true }));
  assert.equal(r.floor, OTTO);
  const ev = w.named("huddle.speaking").at(-1)!.payload;
  assert.deepEqual([ev["who"], ev["kind"], ev["on"], ev["floor"]], [OTTO, "agent", true, OTTO]);
});

test("floor: a person who talks over an agent cuts it; an agent never takes the floor; two people do not cut each other", async () => {
  const { w, id } = await open();
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  await h.speaking(w.agent(OTTO), { huddleId: id, on: true });
  w.clear();
  const cut = view(await h.speaking(w.person(DANA), { huddleId: id, on: true }));
  assert.equal(cut.floor, DANA);
  assert.equal(party(cut, OTTO)!["speaking"], false);
  const [off, on] = w.named("huddle.speaking").map((e) => e.payload);
  assert.deepEqual([off!["who"], off!["on"], off!["cutOff"]], [OTTO, false, true]);
  assert.deepEqual([on!["who"], on!["on"], on!["floor"]], [DANA, true, DANA]);
  assert.equal(await failure(() => h.speaking(w.agent(OTTO), { huddleId: id, on: true })), "validation.precondition_failed:floor_held");
  assert.equal(await failure(() => h.speaking(w.person(MAYA), { huddleId: id, on: true })), "validation.precondition_failed:floor_held");
  const done = view(await h.speaking(w.person(DANA), { huddleId: id, on: false }));
  assert.equal(done.floor, undefined);
  assert.equal(party(view(await h.speaking(w.person(MAYA), { huddleId: id, on: true })), MAYA)!["speaking"], true);
});

test("speaking: a repeat start or stop changes nothing and says nothing", async () => {
  const { w, id } = await open();
  await h.speaking(w.person(DANA), { huddleId: id, on: true });
  w.clear();
  await h.speaking(w.person(DANA), { huddleId: id, on: true });
  assert.deepEqual(w.names(), []);
  await h.speaking(w.person(DANA), { huddleId: id, on: false });
  w.clear();
  await h.speaking(w.person(DANA), { huddleId: id, on: false });
  assert.deepEqual(w.names(), []);
});

test("leave: the huddle goes on while a person is left; the last person out ends it and the agents go with them, voice cut", async () => {
  const { w, id } = await open();
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  const first = view(await h.leave(w.person(DANA), { huddleId: id }));
  assert.equal(first.state, "live");
  assert.equal(party(first, DANA)!["state"], "left");
  await h.speaking(w.agent(OTTO), { huddleId: id, on: true });
  w.clear();
  const last = view(await h.leave(w.person(MAYA), { huddleId: id }));
  assert.equal(last.state, "ended");
  assert.equal(last.endReason, "empty");
  assert.equal(last.floor, undefined);
  assert.equal(party(last, OTTO)!["state"], "left");
  assert.equal(party(last, OTTO)!["speaking"], false);
  assert.deepEqual(w.names(), ["huddle.left", "huddle.speaking", "huddle.left", "huddle.ended"]);
  assert.equal(w.named("huddle.speaking")[0]!.payload["cutOff"], true);
  assert.equal(await failure(() => h.mute(w.person(MAYA), { huddleId: id, on: true })), "validation.precondition_failed:ended");
  // a new start after the end is a new room
  const again = await h.start(w.person(DANA), { threadId: THREAD });
  assert.equal(again.created, true);
  assert.notEqual(view(again).huddleId, id);
});

test("leave and mute need a seat; a stranger to the thread finds no huddle", async () => {
  const { w, id } = await open(harness({ readers: [DANA, MAYA, OTTO] }));
  assert.equal(await failure(() => h.leave(w.person(MAYA), { huddleId: id })), "validation.precondition_failed:not_in");
  assert.equal(await failure(() => h.mute(w.person(LEO), { huddleId: id, on: true })), "validation.not_found");
  assert.equal(await failure(() => h.get(w.person(LEO), { huddleId: id })), "validation.not_found");
});

test("get: the live huddle of a thread, or nothing", async () => {
  const w = harness();
  assert.equal((await h.get(w.person(DANA), { threadId: THREAD })).huddle, null);
  const { id } = await open(w);
  assert.equal(view(await h.get(w.person(MAYA), { threadId: THREAD })).huddleId, id);
  assert.equal(view(await h.get(w.person(MAYA), { huddleId: id })).huddleId, id);
  assert.equal(await failure(() => h.get(w.person(DANA), {})), "validation.precondition_failed:no_target");
  await h.leave(w.person(DANA), { huddleId: id });
  assert.equal((await h.get(w.person(DANA), { threadId: THREAD })).huddle, null);
});

test("every answer and every event fits the generated contract", async () => {
  const w = harness();
  const a = await h.start(w.person(DANA), { threadId: THREAD });
  const id = view(a).huddleId;
  const outs: Array<[string, unknown]> = [["huddles.start", a]];
  outs.push(["huddles.beat", await h.beat(w.person(DANA), { huddleId: id })]);
  outs.push(["huddles.bring", await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA })]);
  outs.push(["huddles.bring", await h.bring(w.person(DANA), { huddleId: id, via: "email", name: "Sam", contact: "sam@example.com" })]);
  outs.push(["huddles.mute", await h.mute(w.person(MAYA), { huddleId: id, on: true })]);
  outs.push(["huddles.speaking", await h.speaking(w.person(DANA), { huddleId: id, on: true })]);
  outs.push(["huddles.get", await h.get(w.person(DANA), { threadId: THREAD })]);
  outs.push(["huddles.leave", await h.leave(w.person(DANA), { huddleId: id })]);
  outs.push(["huddles.leave", await h.leave(w.person(MAYA), { huddleId: id })]);
  for (const [cap, out] of outs) assert.deepEqual(contractErrors(cap, "out", JSON.parse(JSON.stringify(out))), [], cap);
  assert.deepEqual(conformErrors(w), []);
  assert.deepEqual(
    [...new Set(w.names())].sort(),
    ["huddle.ended", "huddle.invited", "huddle.joined", "huddle.left", "huddle.muted", "huddle.speaking", "huddle.started"],
  );
});

test("authority: bringing a guest is outward and counts as send; the rest are plain writes and a read", async () => {
  const caps = (registry as unknown as { capabilities: Array<{ name: string; effects: string; gate?: { act: string; when?: string } }> }).capabilities.filter((c) =>
    c.name.startsWith("huddles."),
  );
  const by = Object.fromEntries(caps.map((c) => [c.name, c]));
  assert.deepEqual(Object.keys(by).sort(), ["huddles.beat", "huddles.bring", "huddles.get", "huddles.guest_act", "huddles.guest_view", "huddles.heard", "huddles.ice", "huddles.leave", "huddles.mute", "huddles.read_reply", "huddles.relay_check", "huddles.relay_secret", "huddles.say", "huddles.signal", "huddles.speaking", "huddles.start"]);
  assert.equal(by["huddles.bring"]!.effects, "outward");
  assert.equal(by["huddles.bring"]!.gate?.act, "send");
  assert.equal(by["huddles.get"]!.effects, "read");
  assert.equal(by["huddles.beat"]!.effects, "read");
  assert.equal(by["huddles.guest_view"]!.effects, "read");
  assert.equal(by["huddles.ice"]!.effects, "read");
  assert.equal(by["huddles.relay_check"]!.effects, "read");
  assert.equal(by["huddles.relay_secret"]!.effects, "read");
  assert.equal(by["huddles.guest_act"]!.effects, "write");
  for (const n of ["huddles.start", "huddles.mute", "huddles.leave", "huddles.speaking", "huddles.say", "huddles.signal"]) {
    assert.equal(by[n]!.effects, "write", n);
    assert.equal(by[n]!.gate, undefined, `${n} needs no gate`);
  }
});

test("the gate: a held send rule holds a guest an agent brings and lets a member through", async () => {
  const cap = (registry as unknown as { capabilities: Array<Record<string, unknown> & { name: string }> }).capabilities.find((c) => c.name === "huddles.bring")!;
  const gate = createGateHook({
    call: async (c: string) => (c === "gate.effective_rule" ? { hold: true } : { granted: false }),
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
  const seed = agentSeed(OWNER);
  assert.deepEqual(await gate.applies(cap as never, { huddleId: "hud_x", via: "phone", contact: "+1" }, seed), { act: "send" });
  assert.equal(await gate.applies(cap as never, { huddleId: "hud_x", via: "member", member: MAYA }, seed), null);
});

test("an agent acts like a person in its chat: it names no chat and no huddle", async () => {
  const w = harness();
  const mine = w.agent(OTTO, THREAD);
  const opened = await h.start(mine, {});
  assert.equal((opened.huddle as { threadId: string }).threadId, THREAD);
  const huddleId = (opened.huddle as { huddleId: string }).huddleId;
  assert.equal(((await h.get(mine, {})).huddle as { huddleId: string }).huddleId, huddleId);
  const muted = await h.mute(mine, { on: true });
  assert.equal((muted.huddle as { parties: Array<{ who: string; muted?: boolean }> }).parties.find((p) => p.who === OTTO)?.muted, true);
  await h.speaking(mine, { on: false });
  await h.leave(mine, {});
  assert.equal((await h.get(w.agent(OTTO), { threadId: THREAD })).huddle, null);
});

test("an agent that opens the huddle is in it alone; a person who opens it seats the chat's agents", async () => {
  const w = harness();
  const a = await h.start(w.agent(OTTO, THREAD), {});
  assert.deepEqual((a.huddle as { parties: Array<{ who: string }> }).parties.map((p) => p.who), [OTTO]);
  const w2 = harness();
  const p = await h.start(w2.person(DANA), { threadId: THREAD });
  assert.deepEqual((p.huddle as { parties: Array<{ who: string }> }).parties.map((x) => x.who).sort(), [DANA, OTTO].sort());
});

test("a page that stops saying it is there is taken out after two and a half minutes; one that still does stays, and so does a seat that never did", async () => {
  const { w, id } = await open();
  await h.start(w.person(MAYA), { threadId: THREAD });
  await h.beat(w.person(DANA), { huddleId: id });
  w.advance(120_000);
  await h.beat(w.person(DANA), { huddleId: id });
  w.advance(120_000);
  h.sweepGone(w.person(DANA));
  const still = view((await h.get(w.person(DANA), { huddleId: id })) as { huddle: unknown });
  assert.equal(party(still, DANA)!["state"], "in", "beat two minutes ago, as a slowed-down tab would");
  w.advance(40_000);
  h.sweepGone(w.person(DANA));
  const after = view((await h.get(w.person(MAYA), { huddleId: id })) as { huddle: unknown });
  assert.equal(party(after, DANA)!["state"], "left");
  assert.equal(party(after, MAYA)!["state"], "in", "this page never beat");
  assert.equal(after.state, "live");
});
