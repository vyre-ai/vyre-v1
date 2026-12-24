// A guest brought from outside: the link, how it is sent, what the link opens and nothing else, and the seat it holds. Fake client; the mail and text senders are the harness's.
import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../handlers/index.ts";
import { DANA, LEO, MAYA, OTTO, THREAD, contractErrors, conformErrors, harness } from "../fixtures/harness.ts";
import { HUDDLE_FULL_LINE } from "../../../lib/huddle-mesh.ts";

type Hud = { huddleId: string; state: string; parties: Array<Record<string, unknown>> };
const view = (r: { huddle: unknown }): Hud => r.huddle as Hud;
const LINK = /https:\/\/space\.example\.com\/p\/huddle\/([A-Za-z0-9_-]{43})\//;
const tokenIn = (text: unknown): string => LINK.exec(String(text))![1]!;
const fails = async (f: () => unknown): Promise<string> => {
  try {
    await f();
  } catch (e) {
    const x = (e as { error: { code: string; details?: { reason?: string }; message: string } }).error;
    return `${x.code}${x.details?.reason ? `:${x.details.reason}` : ""}`;
  }
  return "none";
};
async function room(o: Parameters<typeof harness>[0] = {}) {
  const w = harness({ readers: [DANA, MAYA, LEO, "usr_eve", OTTO], ...o });
  const id = view(await h.start(w.person(DANA), { threadId: THREAD })).huddleId;
  w.clear();
  w.frames.length = 0;
  return { w, id };
}

test("email: the link goes out by the Space's mail sender, once, under a key that names this bring; the caller never sees it", async () => {
  const { w, id } = await room();
  const r = await h.bring(w.person(DANA), { huddleId: id, via: "email", name: "Sam", contact: "sam@example.com" });
  assert.equal(r.delivery, "sent");
  assert.equal("link" in r, false, "a link sent by mail is not shown to the caller");
  assert.deepEqual(w.sent.map((s) => s.cap), ["mail.send"]);
  const m = w.sent[0]!.input as { mailboxId: string; senderId: string; route?: string; to: Array<{ address: string }>; subject: string; text: string; idempotencyKey: string };
  assert.deepEqual([m.mailboxId, m.senderId, m.route, m.to], ["mbx_space", "mbx_space", "space_domain", [{ address: "sam@example.com" }]]);
  assert.match(m.text, LINK);
  assert.match(m.idempotencyKey, /^huddle-invite:hud_[a-z0-9]+:guest:[0-9a-f]{16}:1$/);
  // the token itself is nowhere the room keeps things
  const token = tokenIn(m.text);
  assert.ok(!JSON.stringify(w.rows(`SELECT * FROM "huddles_party"`)).includes(token), "only a hash is stored");
  assert.ok(!JSON.stringify(w.emitted).includes(token) && !JSON.stringify(w.frames).includes(token) && !JSON.stringify(w.warns).includes(token));
  assert.ok(!JSON.stringify(w.warns).includes("sam@example.com"));
  assert.deepEqual(contractErrors("huddles.bring", "out", JSON.parse(JSON.stringify(r))), []);
});

test("phone: a text through the Space's text sender; no sender, a held mail and a refused text leave the guest invited and say so", async () => {
  const { w, id } = await room();
  const r = await h.bring(w.person(DANA), { huddleId: id, via: "phone", contact: "+1 650 555 0100" });
  assert.equal(r.delivery, "sent");
  assert.deepEqual(w.sent.map((s) => [s.cap, (s.input as { numberId?: string }).numberId, (s.input as { to?: string }).to]), [["telephony.send_sms", "num_space", "+1 650 555 0100"]]);
  assert.match(String((w.sent[0]!.input as { body: string }).body), LINK);

  w.answers.sms = { status: "suppressed" };
  assert.equal((await h.bring(w.person(DANA), { huddleId: id, via: "phone", contact: "+1 650 555 0101" })).delivery, "failed");
  w.answers.mail = Object.assign(new Error("hold"), { error: { code: "permission.needs_approval" } });
  assert.equal((await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "a@example.com" })).delivery, "held");
  const guests = w.rows(`SELECT "state" FROM "huddles_party" WHERE "kind" = 'outside'`);
  assert.equal(guests.length, 3);
  assert.ok(guests.every((g) => g["state"] === "invited"));
  // the mail module itself holding the send (a window or a limit) is also held, and no sender at all is a failure
  const two = await room();
  two.w.answers.mail = { status: "held" };
  assert.equal((await h.bring(two.w.person(DANA), { huddleId: two.id, via: "email", contact: "b@example.com" })).delivery, "held");
  two.w.answers.senders = false;
  assert.equal((await h.bring(two.w.person(DANA), { huddleId: two.id, via: "email", contact: "c@example.com" })).delivery, "failed");
});

test("link: the caller is handed the address to give; no contact is needed and each is its own seat", async () => {
  const { w, id } = await room();
  const a = await h.bring(w.person(DANA), { huddleId: id, via: "link", name: "Sam" });
  const b = await h.bring(w.person(DANA), { huddleId: id, via: "link" });
  assert.equal(a.delivery, "link");
  assert.match(String(a.link), LINK);
  assert.notEqual(tokenIn(a.link), tokenIn(b.link));
  assert.equal(w.sent.length, 0, "nothing was sent");
  assert.equal(w.rows(`SELECT 1 FROM "huddles_party" WHERE "kind" = 'outside'`).length, 2);
});

test("no public address: a link by hand is a path on this server, and a mail has nothing to send", async () => {
  const { w, id } = await room({ publicBase: null });
  assert.match(String((await h.bring(w.person(DANA), { huddleId: id, via: "link" })).link), /^\/p\/huddle\/[A-Za-z0-9_-]{43}\/$/);
  assert.equal((await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" })).delivery, "failed");
  assert.equal(w.sent.length, 0);
});

test("a second bring is a new link and the old one stops; a guest who is already on the line is not sent another", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  const first = tokenIn((w.sent[0]!.input as { text: string }).text);
  w.advance(11 * 60_000);
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "SAM@example.com" });
  const second = tokenIn((w.sent[1]!.input as { text: string }).text);
  assert.notEqual(first, second);
  assert.equal(w.rows(`SELECT 1 FROM "huddles_party" WHERE "kind" = 'outside'`).length, 1, "one seat");
  assert.equal(await fails(() => h.guestView(w.person(DANA), { token: first })), "auth.bad_credentials");
  assert.ok((await h.guestView(w.person(DANA), { token: second })).me);
  assert.match(String((w.sent[1]!.input as { idempotencyKey: string }).idempotencyKey), /:2$/);
  await h.guestAct(w.person(DANA), { token: second, op: "join", name: "Sam" });
  w.advance(11 * 60_000);
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  assert.equal(w.sent.length, 2, "already in: nothing more is sent");
});

test("a link opens nothing but its own seat: every bad link gets the same refusal", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  const token = tokenIn((w.sent[0]!.input as { text: string }).text);
  const bad = ["", "short", "x".repeat(43), `${token.slice(0, 42)}${token.endsWith("A") ? "B" : "A"}`];
  for (const t of bad) assert.equal(await fails(() => h.guestView(w.person(DANA), { token: t })), "auth.bad_credentials", t);
  const ok = await h.guestView(w.person(DANA), { token });
  assert.deepEqual(contractErrors("huddles.guest_view", "out", JSON.parse(JSON.stringify(ok))), []);
  assert.equal(ok.me.state, "invited");
  assert.ok(!JSON.stringify(ok).includes("sam@example.com") && !JSON.stringify(ok).includes(token), "no contact and no token in what the page reads");
  // it runs out
  w.advance(8 * 3_600_000 + 1);
  assert.equal(await fails(() => h.guestView(w.person(DANA), { token })), "auth.bad_credentials");
});

test("a link stops when the huddle is over", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  const token = tokenIn((w.sent[0]!.input as { text: string }).text);
  await h.leave(w.person(DANA), { huddleId: id });
  assert.equal(await fails(() => h.guestView(w.person(DANA), { token })), "auth.bad_credentials");
});

test("join: the guest is in with their name, the room hears, and the page gets the people's names", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  const token = tokenIn((w.sent[0]!.input as { text: string }).text);
  w.clear();
  w.frames.length = 0;
  const j = (await h.guestAct(w.person(DANA), { token, op: "join", name: "  Sam Rivera  " })) as { me: { who: string; state: string; name: string }; names: Record<string, string>; huddle: Hud };
  assert.deepEqual([j.me.state, j.me.name], ["in", "Sam Rivera"]);
  assert.equal(j.names[DANA], "Dana Wine");
  assert.equal(((j as unknown) as { ice: { servers: Array<{ username: string }> } }).ice.servers[0]!.username, `1:${id}:${j.me.who}`, "the guest is given the relay for this huddle");
  assert.deepEqual(w.names(), ["huddle.joined"]);
  assert.equal(w.named("huddle.joined")[0]!.payload["kind"], "outside");
  const roster = w.frames.filter((f) => f.frame["t"] === "hroster");
  assert.deepEqual(roster[0]!.to.sort(), [DANA, j.me.who].sort(), "the person and the guest are both told");
  assert.deepEqual(conformErrors(w), []);
});

test("signals pass both ways between a guest and a person, and nowhere else", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  const token = tokenIn((w.sent[0]!.input as { text: string }).text);
  const me = ((await h.guestAct(w.person(DANA), { token, op: "join" })) as { me: { who: string } }).me.who;
  w.frames.length = 0;
  await h.guestAct(w.person(DANA), { token, op: "signal", to: DANA, kind: "offer", data: { sdp: "x" } });
  assert.deepEqual(w.frames, [{ to: [DANA], frame: { t: "hsig", huddleId: id, from: me, kind: "offer", data: { sdp: "x" } } }]);
  w.frames.length = 0;
  await h.signal(w.person(DANA), { huddleId: id, to: me, kind: "answer", data: { sdp: "y" } });
  assert.deepEqual(w.frames, [{ to: [me], frame: { t: "hsig", huddleId: id, from: DANA, kind: "answer", data: { sdp: "y" } } }]);
  assert.equal(await fails(() => h.guestAct(w.person(DANA), { token, op: "signal", to: OTTO, kind: "offer", data: {} })), "validation.precondition_failed:not_in", "not to an agent");
  assert.equal(await fails(() => h.guestAct(w.person(DANA), { token, op: "signal", to: LEO, kind: "offer", data: {} })), "validation.precondition_failed:not_in", "not to someone outside it");
  assert.equal(await fails(() => h.guestAct(w.person(DANA), { token, op: "signal", to: me, kind: "offer", data: {} })), "validation.precondition_failed:not_in", "not to itself");
});

test("an agent speaking reaches the people, never the guest", async () => {
  const { w, id } = await room();
  const link = (await h.bring(w.person(DANA), { huddleId: id, via: "link" })).link as string;
  const t = /\/p\/huddle\/([A-Za-z0-9_-]{43})\//.exec(link)![1]!;
  const me = ((await h.guestAct(w.person(DANA), { token: t, op: "join" })) as { me: { who: string } }).me.who;
  w.frames.length = 0;
  await h.say(w.agent(OTTO, THREAD), { text: "Hello there.", idempotencyKey: "g1" });
  const audio = w.frames.find((f) => f.frame["t"] === "haudio")!;
  assert.deepEqual(audio.to, [DANA]);
  assert.ok(me.startsWith("guest:"));
});

test("mute and leave by a guest; leaving gives the seat up, and the last one out ends the huddle", async () => {
  const { w, id } = await room();
  const t = (await h.bring(w.person(DANA), { huddleId: id, via: "link" })).link!.split("/").at(-2)!;
  const me = ((await h.guestAct(w.person(DANA), { token: t, op: "join" })) as { me: { who: string } }).me.who;
  await h.guestAct(w.person(DANA), { token: t, op: "mute", on: true });
  assert.equal(w.rows(`SELECT "muted" FROM "huddles_party" WHERE "who" = ?`, me)[0]!["muted"], 1);
  await h.leave(w.person(DANA), { huddleId: id });
  assert.equal(view(await h.get(w.person(MAYA), { threadId: THREAD }) as never).state, "live", "a guest is still there");
  await h.guestAct(w.person(DANA), { token: t, op: "leave" });
  assert.equal(w.rows(`SELECT "state" FROM "huddles_huddle"`)[0]!["state"], "ended");
});

test("a guest holds a seat from the invitation: four seats in all, people and guests together", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "a@example.com" });
  await h.bring(w.person(DANA), { huddleId: id, via: "link" });
  assert.equal(await fails(() => h.bring(w.person(DANA), { huddleId: id, via: "member", member: LEO })), "validation.precondition_failed:full");
  assert.equal(await fails(() => h.bring(w.person(DANA), { huddleId: id, via: "phone", contact: "+1 650 555 0100" })), "validation.precondition_failed:full");
  // an invited guest joining takes the seat they already hold, never a fifth
  const t = tokenIn((w.sent[0]!.input as { text: string }).text);
  await h.guestAct(w.person(DANA), { token: t, op: "join" });
  // and a guest who leaves gives it up, so rejoining needs room again
  await h.guestAct(w.person(DANA), { token: t, op: "leave" });
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: LEO });
  assert.equal(await fails(() => h.guestAct(w.person(DANA), { token: t, op: "join" })), "validation.precondition_failed:full");
  assert.equal(HUDDLE_FULL_LINE, "Huddles hold up to 4 people for now.");
});

test("a guest must join before anything else", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  const t = tokenIn((w.sent[0]!.input as { text: string }).text);
  assert.equal(await fails(() => h.guestAct(w.person(DANA), { token: t, op: "mute", on: true })), "validation.precondition_failed:not_in");
  assert.equal(await fails(() => h.guestAct(w.person(DANA), { token: t, op: "signal", to: DANA, kind: "offer" })), "validation.precondition_failed:not_in");
});

test("a seat's name is random: nothing about the contact can be worked out from it, and the same contact keeps its seat", async () => {
  const a = await room();
  const b = await room();
  await h.bring(a.w.person(DANA), { huddleId: a.id, via: "email", contact: "sam@example.com" });
  await h.bring(b.w.person(DANA), { huddleId: b.id, via: "email", contact: "sam@example.com" });
  const seatOf = (w: typeof a.w) => String(w.rows(`SELECT "who" FROM "huddles_party" WHERE "kind" = 'outside'`)[0]!["who"]);
  assert.match(seatOf(a.w), /^guest:[0-9a-f]{16}$/);
  assert.notEqual(seatOf(a.w), seatOf(b.w), "the same person has a different seat in another huddle");
  const { createHash } = await import("node:crypto");
  for (const via of ["email", "phone"])
    assert.notEqual(seatOf(a.w), `guest:${createHash("sha256").update(`${via}:sam@example.com`).digest("hex").slice(0, 16)}`, "not the old hash of the contact");
});

test("the same contact is sent a link once in ten minutes", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  assert.equal(await fails(() => h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "SAM@example.com" })), "validation.precondition_failed:too_soon");
  assert.equal(w.sent.length, 1, "nothing more went out");
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "other@example.com" });
  w.advance(10 * 60_000 + 1);
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  assert.equal(w.sent.length, 3);
});

test("a guest is shown the room without the chat, who started it, or who brought whom", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  const token = tokenIn((w.sent[0]!.input as { text: string }).text);
  const v = await h.guestView(w.person(DANA), { token });
  const text = JSON.stringify(v);
  assert.ok(!text.includes(THREAD) && !text.includes("startedBy") && !text.includes("broughtBy"));
  assert.deepEqual(contractErrors("huddles.guest_view", "out", JSON.parse(text)), []);
  const j = await h.guestAct(w.person(DANA), { token, op: "join" });
  assert.ok(!JSON.stringify(j).includes(THREAD) && !JSON.stringify(j).includes("broughtBy"));
});

test("a new link, a guest leaving and the huddle ending each close the guest's open stream", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  const first = tokenIn((w.sent[0]!.input as { text: string }).text);
  const seat = String(w.rows(`SELECT "who" FROM "huddles_party" WHERE "kind" = 'outside'`)[0]!["who"]);
  assert.equal(w.dropped.length, 0, "a first link has no stream to close");
  w.advance(11 * 60_000);
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  assert.deepEqual(w.dropped, [seat], "the old link's stream is closed at once");
  const second = tokenIn((w.sent[1]!.input as { text: string }).text);
  assert.notEqual(first, second);
  await h.guestAct(w.person(DANA), { token: second, op: "join" });
  await h.guestAct(w.person(DANA), { token: second, op: "leave" });
  assert.equal(w.dropped.filter((k) => k === seat).length, 2);
  await h.guestAct(w.person(DANA), { token: second, op: "join" });
  w.dropped.length = 0;
  await h.leave(w.person(DANA), { huddleId: id });
  // the last person is out but a guest is still on the line, so the huddle goes on; the guest leaving is what ends it
  assert.deepEqual(await h.guestAct(w.person(DANA), { token: second, op: "leave" }), { left: true });
  assert.equal(w.rows(`SELECT "state" FROM "huddles_huddle"`)[0]!["state"], "ended");
  assert.equal(await fails(() => h.guestAct(w.person(DANA), { token: second, op: "join" })), "auth.bad_credentials", "and the link is no longer one");
  assert.ok(w.dropped.includes(seat), "and when the huddle ends");
});

test("the same contact is sent a link once in ten minutes across every huddle of the Space, and only a hash of it is kept for that", async () => {
  const w = harness({ readers: [DANA, MAYA, LEO, OTTO] });
  const a = view(await h.start(w.person(DANA), { threadId: THREAD })).huddleId;
  const b = view(await h.start(w.person(MAYA), { threadId: "thr_other" })).huddleId;
  await h.bring(w.person(DANA), { huddleId: a, via: "email", contact: "sam@example.com" });
  assert.equal(await fails(() => h.bring(w.person(MAYA), { huddleId: b, via: "email", contact: "Sam@Example.com" })), "validation.precondition_failed:too_soon", "another huddle, another person bringing");
  assert.equal(w.sent.length, 1);
  assert.ok(!JSON.stringify(w.rows(`SELECT * FROM "huddles_sent"`)).includes("sam@example.com"), "only a hash");
  w.advance(10 * 60_000 + 1);
  await h.bring(w.person(MAYA), { huddleId: b, via: "email", contact: "sam@example.com" });
  assert.equal(w.sent.length, 2);
});

test("a guest can ask again for the relay's credentials", async () => {
  const { w, id } = await room();
  const t = (await h.bring(w.person(DANA), { huddleId: id, via: "link" })).link!.split("/").at(-2)!;
  assert.equal(await fails(() => h.guestAct(w.person(DANA), { token: t, op: "ice" })), "validation.precondition_failed:not_in", "not before they are in");
  const me = ((await h.guestAct(w.person(DANA), { token: t, op: "join" })) as { me: { who: string } }).me.who;
  const r = (await h.guestAct(w.person(DANA), { token: t, op: "ice" })) as { ice: { servers: Array<{ username: string }> } };
  assert.equal(r.ice.servers[0]!.username, `1:${id}:${me}`);
});

test("a send that failed does not start the wait: it is tried again at once; one that went out, or is held for a yes, does", async () => {
  const { w, id } = await room();
  w.answers.senders = false;
  assert.equal((await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" })).delivery, "failed");
  assert.equal(w.rows(`SELECT * FROM "huddles_sent"`).length, 0, "nothing was kept");
  w.answers.senders = true;
  assert.equal((await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" })).delivery, "sent", "tried again at once");
  assert.equal(await fails(() => h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" })), "validation.precondition_failed:too_soon");
  w.answers.mail = { status: "held" };
  assert.equal((await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "held@example.com" })).delivery, "held");
  assert.equal(await fails(() => h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "held@example.com" })), "validation.precondition_failed:too_soon");
});

test("an agent working in a chat brings someone into that chat's huddle, opening it if there is none, and leaves it without naming it", async () => {
  const w = harness({ readers: [DANA, MAYA, LEO, OTTO] });
  // no huddle yet: bringing opens one, with the agent and the chat's own agents in it
  const r = await h.bring(w.agent(OTTO, THREAD), { via: "member", member: MAYA });
  const hud = view(r);
  assert.equal(hud.state, "live");
  const ins = hud.parties.filter((p) => p["state"] === "in").map((p) => p["who"]).sort();
  assert.deepEqual(ins, [MAYA, OTTO].sort());
  assert.equal(w.named("huddle.started").length, 1);
  // again from the same chat: the same huddle, no second one
  await h.bring(w.agent(OTTO, THREAD), { via: "link" });
  assert.equal(w.named("huddle.started").length, 1);
  assert.equal((await h.get(w.person(DANA), { threadId: THREAD })).huddle !== null, true);
  // leaving without naming it
  const out = view(await h.leave(w.agent(OTTO, THREAD), {}));
  assert.equal(out.parties.find((p) => p["who"] === OTTO)!["state"], "left");
  assert.equal(await fails(() => h.leave(w.agent(OTTO, "thr_elsewhere"), {})), "validation.precondition_failed:no_huddle", "a chat with no huddle");
  assert.equal(await fails(() => h.leave(w.agent(OTTO), {})), "validation.precondition_failed:no_huddle", "a call from no chat");
});
