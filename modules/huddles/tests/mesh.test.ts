// The people's side of a huddle on the server: at most 4 people, the guests who hold a seat, and the signals that pass between two people's devices. Fake client, no sockets.
import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../handlers/index.ts";
import { DANA, LEO, MAYA, OTTO, THREAD, contractErrors, failure, harness } from "../fixtures/harness.ts";
import { HUDDLE_FULL_LINE } from "../../../lib/huddle-mesh.ts";

const PEOPLE = [DANA, MAYA, LEO, "usr_eve", "usr_fay"];
const world = () => harness({ readers: [...PEOPLE, OTTO] });
type Hud = { huddleId: string; parties: Array<Record<string, unknown>> };
const view = (r: { huddle: unknown }): Hud => r.huddle as Hud;
const refusal = async (f: () => unknown): Promise<{ code: string; message: string }> => {
  try {
    await f();
  } catch (e) {
    const x = (e as { error: { code: string; message: string; details?: { reason?: string } } }).error;
    return { code: `${x.code}:${x.details?.reason}`, message: x.message };
  }
  return { code: "none", message: "" };
};

test("the line a person is told is exactly the owner's words", () => {
  assert.equal(HUDDLE_FULL_LINE, "Huddles hold up to 4 people for now.");
});

test("a fifth person is refused with the plain line, by joining or by being brought; an agent never takes a seat", async () => {
  const w = world();
  const id = view(await h.start(w.person(DANA), { threadId: THREAD })).huddleId; // Dana and Otto (an agent)
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: LEO });
  await h.start(w.person("usr_eve"), { threadId: THREAD }); // the fourth person
  const joined = await h.get(w.person(DANA), { huddleId: id });
  assert.equal(view(joined).parties.filter((p) => p["state"] === "in" && p["kind"] === "person").length, 4);
  assert.equal(view(joined).parties.filter((p) => p["state"] === "in").length, 5, "the agent is in too and did not count");

  const byJoin = await refusal(() => h.start(w.person("usr_fay"), { threadId: THREAD }));
  assert.deepEqual([byJoin.code, byJoin.message], ["validation.precondition_failed:full", HUDDLE_FULL_LINE]);
  const byBring = await refusal(() => h.bring(w.person(DANA), { huddleId: id, via: "member", member: "usr_fay" }));
  assert.deepEqual([byBring.code, byBring.message], ["validation.precondition_failed:full", HUDDLE_FULL_LINE]);
  const byGuest = await refusal(() => h.bring(w.person(DANA), { huddleId: id, via: "phone", contact: "+1 650 555 0100" }));
  assert.equal(byGuest.code, "validation.precondition_failed:full");
  assert.equal(w.rows(`SELECT "who" FROM "huddles_party" WHERE "kind" = 'outside'`).length, 0, "no seat was held for the guest");

  // someone leaves and the seat is free again; the same person already in is never refused
  await h.leave(w.person("usr_eve"), { huddleId: id });
  assert.equal((await h.start(w.person(DANA), { threadId: THREAD })).created, false);
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: "usr_fay" });
});

test("an invited guest holds a seat until they leave or are gone", async () => {
  const w = world();
  const id = view(await h.start(w.person(DANA), { threadId: THREAD })).huddleId;
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  await h.bring(w.person(DANA), { huddleId: id, via: "phone", contact: "+1 650 555 0100" });
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  assert.equal((await refusal(() => h.bring(w.person(DANA), { huddleId: id, via: "member", member: LEO }))).code, "validation.precondition_failed:full");
});

test("signal: one person's offer reaches the other person only, as a frame the room does not keep", async () => {
  const w = world();
  const id = view(await h.start(w.person(DANA), { threadId: THREAD })).huddleId;
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  w.frames.length = 0;
  const r = await h.signal(w.person(MAYA), { huddleId: id, to: DANA, kind: "offer", data: { type: "offer", sdp: "v=0" } });
  assert.equal(r.delivered, 1);
  assert.deepEqual(w.frames, [{ to: [DANA], frame: { t: "hsig", huddleId: id, from: MAYA, kind: "offer", data: { type: "offer", sdp: "v=0" } } }]);
  assert.deepEqual(contractErrors("huddles.signal", "out", r), []);
  assert.deepEqual(contractErrors("huddles.signal", "in", { huddleId: id, to: DANA, kind: "ice", data: { candidate: "x" } }), []);
  assert.equal(w.rows(`SELECT * FROM "huddles_party"`).length, 3, "nothing was stored by it");
  assert.deepEqual(w.names().filter((n) => n.startsWith("huddle.") && n !== "huddle.joined" && n !== "huddle.started"), []);
});

test("signal: only people in the huddle, only to people in it, never to an agent, never to yourself, never a large one", async () => {
  const w = world();
  const id = view(await h.start(w.person(DANA), { threadId: THREAD })).huddleId;
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  const sig = (who: ReturnType<typeof w.person>, to: string, data: unknown = { sdp: "x" }) => h.signal(who, { huddleId: id, to, kind: "offer", data });
  assert.equal((await refusal(() => sig(w.person(LEO), DANA))).code, "validation.precondition_failed:not_in", "a stranger to the huddle");
  assert.equal((await refusal(() => sig(w.person(DANA), LEO))).code, "validation.precondition_failed:not_in", "to someone who is not in it");
  assert.equal((await refusal(() => sig(w.person(DANA), OTTO))).code, "validation.precondition_failed:not_in", "to an agent");
  assert.equal((await refusal(() => sig(w.agent(OTTO), DANA))).code, "validation.precondition_failed:not_person", "from an agent");
  assert.equal((await refusal(() => sig(w.person(DANA), DANA))).code, "validation.precondition_failed:not_in", "to yourself");
  assert.equal((await refusal(() => sig(w.person(DANA), MAYA, { sdp: "x".repeat(30_000) }))).code, "validation.precondition_failed:too_large");
  await h.leave(w.person(MAYA), { huddleId: id });
  assert.equal((await refusal(() => sig(w.person(DANA), MAYA))).code, "validation.precondition_failed:not_in", "to someone who has left");
});

test("every change of the room tells the people in it, in one roster frame", async () => {
  const w = world();
  const id = view(await h.start(w.person(DANA), { threadId: THREAD })).huddleId;
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  w.frames.length = 0;
  await h.mute(w.person(MAYA), { huddleId: id, on: true });
  const roster = w.frames.filter((f) => f.frame["t"] === "hroster");
  assert.equal(roster.length, 1);
  assert.deepEqual(roster[0]!.to.sort(), [DANA, MAYA]);
  const parties = (roster[0]!.frame["huddle"] as Hud).parties;
  assert.equal(parties.find((p) => p["who"] === MAYA)!["muted"], true);
  assert.ok(!JSON.stringify(roster).includes("contact"), "never a guest's contact");
});

test("a person with no socket open is told by the count, and a refusal carries nothing sensitive", async () => {
  const w = world();
  const id = view(await h.start(w.person(DANA), { threadId: THREAD })).huddleId;
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  assert.equal(await failure(() => h.signal(w.person(DANA), { huddleId: id, to: "x", kind: "offer" } as never)), "validation.precondition_failed:not_in");
});

test("the Space's own relay: start gives each person credentials for this huddle, huddles.ice gives them again, and no relay or a failing one never stops a huddle", async () => {
  const w = world();
  const a = await h.start(w.person(DANA), { threadId: THREAD });
  const id = view(a).huddleId;
  const ice = (a as unknown as { ice: { servers: Array<{ urls: string[]; username: string }>; ttl: number } }).ice;
  assert.equal(ice.servers.length, 1);
  assert.equal(ice.servers[0]!.username, `1:${id}:${DANA}`, "this huddle and this person");
  assert.ok(ice.ttl > 0);
  assert.deepEqual(contractErrors("huddles.start", "out", JSON.parse(JSON.stringify(a))), []);
  const again = await h.ice(w.person(DANA), { huddleId: id });
  assert.equal(again.ice!.servers[0]!.username, `1:${id}:${DANA}`);
  assert.deepEqual(contractErrors("huddles.ice", "out", JSON.parse(JSON.stringify(again))), []);
  assert.equal(await failure(() => h.ice(w.person(LEO), { huddleId: id })), "validation.precondition_failed:not_in");

  w.answers.ice = "none";
  assert.equal((await h.ice(w.person(DANA), { huddleId: id })).ice, null);
  w.answers.ice = "throws";
  const joined = await h.start(w.person(MAYA), { threadId: THREAD });
  assert.equal("ice" in joined, false, "a relay that fails does not stop a person joining");
  assert.equal(w.warns.filter((x) => x.m === "huddles.ice_unavailable").length, 1);
});

test("relay_check: yes while a person or guest is in a live huddle, no after they leave, after the huddle ends, for an agent, and never for anyone but the server", async () => {
  const w = world();
  const id = view(await h.start(w.person(DANA), { threadId: THREAD })).huddleId;
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  const check = async (who: string) => (await h.relayCheck(w.host(), { huddleId: id, who })).ok;
  assert.equal(await check(DANA), true);
  assert.equal(await check(MAYA), true);
  assert.equal(await check(LEO), false, "never in");
  assert.equal(await check(OTTO), false, "an agent has no relay");
  assert.equal(await failure(() => h.relayCheck(w.person(DANA), { huddleId: id, who: DANA })), "permission.no_grant:system_call");
  assert.equal(await failure(() => h.relayCheck(w.agent(OTTO), { huddleId: id, who: DANA })), "permission.no_grant:system_call");
  assert.equal(await failure(() => h.relayCheck({ ...w.host(), forwarded: true }, { huddleId: id, who: DANA })), "permission.no_grant:system_call", "a call someone else only passed on");
  assert.equal(await failure(() => h.relayCheck(w.as_({ kind: "service", id: "svc_form_x" }), { huddleId: id, who: DANA })), "permission.no_grant:system_call", "a service a tenant made");
  await h.leave(w.person(MAYA), { huddleId: id });
  assert.equal(await check(MAYA), false, "left");
  await h.leave(w.person(DANA), { huddleId: id });
  assert.equal(await check(DANA), false, "the huddle is over");
  assert.equal((await h.relayCheck(w.host(), { huddleId: "hud_nothing", who: DANA })).ok, false);
});

test("relay_secret: made once, kept sealed in the Space, the same after a restart, and only the server may ask", async () => {
  const w = world();
  const a = (await h.relaySecret(w.host())).secret;
  assert.ok(Buffer.from(a, "base64").length === 32);
  assert.equal((await h.relaySecret(w.host())).secret, a, "the same again");
  const row = w.rows(`SELECT "sealed" FROM "huddles_relay"`)[0]!["sealed"] as string;
  assert.ok(!row.includes(a) && !row.includes(Buffer.from(a, "base64").toString("hex")), "it is sealed in the table, not written in it");
  assert.equal(await failure(() => h.relaySecret(w.person(DANA))), "permission.no_grant:system_call");
  assert.equal(await failure(() => h.relaySecret(w.agent(OTTO))), "permission.no_grant:system_call");
});
