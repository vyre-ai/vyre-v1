import { test } from "node:test";
import assert from "node:assert/strict";
import { ADMIN, BO, GUEST, harness, HOST } from "../fixtures/harness.ts";

const text = (words: string) => ({ slide: { kind: "text", text: words } });
const words = async (h: ReturnType<typeof harness>) => (await h.call("tv.show", {})).slides.map((s) => s["text"]);

test("slides show in the order they were added, move and can be taken off", async () => {
  const h = harness();
  const a = await h.call("tv.add", text("one"));
  await h.call("tv.add", text("two"));
  const c = await h.call("tv.add", text("three"));
  await h.call("tv.move", { id: c.id, to: 0 });
  assert.deepEqual(await words(h), ["three", "one", "two"]);
  await h.call("tv.remove", { id: a.id });
  assert.deepEqual(await words(h), ["three", "two"]);
  await h.call("tv.change", { id: c.id, ...text("  last  ") });
  assert.deepEqual(await words(h), ["last", "two"]);
  await assert.rejects(h.call("tv.remove", { id: a.id }), /not on the TV/);
});

test("only an admin's own press changes the slides, and a guest sees none", async () => {
  const h = harness();
  const { id } = await h.call("tv.add", text("hello"));
  const notAllowed = [
    BO,
    { id: ADMIN.id, origin: "mcp" },
    { id: "agt_vy", kind: "agent" as const, actingFor: ADMIN.id },
  ];
  for (const who of notAllowed) {
    await assert.rejects(h.call("tv.add", text("mine"), who), /Only an admin/);
    await assert.rejects(h.call("tv.change", { id, ...text("mine") }, who), /Only an admin/);
    await assert.rejects(h.call("tv.move", { id, to: 0 }, who), /Only an admin/);
    await assert.rejects(h.call("tv.remove", { id }, who), /Only an admin/);
  }
  assert.deepEqual(await words(h), ["hello"]);
  assert.equal((await h.call("tv.show", {}, BO)).canChange, false);
  await assert.rejects(h.call("tv.show", {}, GUEST), /people who work here/);
});

test("a slide that can not be drawn is refused", async () => {
  const h = harness();
  const bad: Array<[Record<string, unknown>, RegExp]> = [
    [{ kind: "number" }, /which number/],
    [{ kind: "text", text: "   " }, /what this slide should say/],
    [{ kind: "countdown", text: "Porto" }, /which day/],
    [{ kind: "countdown", date: "2026-02-30" }, /not a day/],
    [{ kind: "number", number: "calls", as: "bar" }, /needs a goal/],
    [{ kind: "number", number: "calls", as: "places", goal: 50 }, /20 or less/],
  ];
  for (const [slide, why] of bad) await assert.rejects(h.call("tv.add", { slide }), why);
  assert.equal((await h.call("tv.show", {})).slides.length, 0);
});

test("a number slide shows what the numbers engine says, this month beside the same days of November", async () => {
  const h = harness({ numbers: (a) => ({ known: true, value: a.from === "2026-12-01" ? 9 : 6, meaning: "company" }) });
  await h.call("tv.add", { slide: { kind: "number", number: "booked call", period: "month" } });
  const [slide] = (await h.call("tv.show", {}, BO)).slides;
  assert.deepEqual(slide!.figure, { known: true, value: 9, periodName: "This month", was: 6, wasName: "November" });
  assert.deepEqual(h.asked, [
    { name: "booked call", from: "2026-12-01", to: "2026-12-22", by: BO.id },
    { name: "booked call", from: "2026-11-01", to: "2026-11-22", by: BO.id },
  ]);
});

test("today is the company's day, and a number nobody has stays unknown", async () => {
  const h = harness({ now: "2026-12-22T20:00:00Z" });
  await h.call("tv.add", { slide: { kind: "number", number: "replies", period: "today" } });
  const shown = await h.call("tv.show", {});
  assert.equal(shown.today, "2026-12-23");
  assert.equal(shown.slides[0]!.figure!["known"], false);
  assert.equal("value" in shown.slides[0]!.figure!, false);
  assert.match(String(shown.slides[0]!.figure!["ask"]), /Where does this number live/);
  assert.deepEqual(h.asked, [{ name: "replies", from: "2026-12-23", to: "2026-12-23", by: ADMIN.id }]);
});

test("an agent working for a guest, or a caller working for nobody, sees no TV", async () => {
  const h = harness();
  await h.call("tv.add", text("hello"));
  const no = [
    { id: "agt_vy", kind: "agent" as const, actingFor: GUEST.id },
    { id: "agt_vy", kind: "agent" as const },
    { id: "svc_other", kind: "service" as const },
  ];
  for (const who of no) await assert.rejects(h.call("tv.show", {}, who), /people who work here/);
  const [slide] = (await h.call("tv.show", {}, { id: "agt_vy", kind: "agent", actingFor: BO.id })).slides;
  assert.equal(slide!["text"], "hello");
});

test("a number slide says who keeps the number", async () => {
  const h = harness({ keeper: "agt_mira", numbers: () => ({ known: true, value: 3 }) });
  await h.call("tv.add", { slide: { kind: "number", number: "booked calls" } });
  const [slide] = (await h.call("tv.show", {})).slides;
  assert.equal((slide!["figure"] as { keeper?: string }).keeper, "agt_mira");
});

const askedBy = (person: string) => ({ id: "agt_vy", kind: "agent" as const, actingFor: person, asked: person });

test("an agent adds, changes, moves and takes off slides for the admin who asked it", async () => {
  const h = harness();
  const a = await h.call("tv.add", text("one"), askedBy(ADMIN.id));
  const b = await h.call("tv.add", text("two"), askedBy(ADMIN.id));
  await h.call("tv.change", { id: a.id, ...text("first") }, askedBy(ADMIN.id));
  await h.call("tv.move", { id: b.id, to: 0 }, askedBy(ADMIN.id));
  assert.deepEqual(await words(h), ["two", "first"]);
  await h.call("tv.remove", { id: b.id }, askedBy(ADMIN.id));
  assert.deepEqual(await words(h), ["first"]);
  await assert.rejects(h.call("tv.add", text("no"), askedBy(BO.id)), /Only an admin/);
  await assert.rejects(h.call("tv.add", text("no"), { id: "agt_vy", kind: "agent", actingFor: ADMIN.id, asked: BO.id }), /Only an admin/);
});

test("with a TV on, an agent changes slides without touching what the TV may read, and adds no new list", async () => {
  const h = harness({ listOfNumber: { calls: "rtp_call", leads: "rtp_lead", booked: "rtp_call" } });
  const { code } = await h.call("tv.code", {}, HOST);
  await h.call("tv.pair", { code });
  const num = (number: string) => ({ slide: { kind: "number", number } });
  const calls = await h.call("tv.add", num("calls"));
  const note = await h.call("tv.add", text("hello"));
  const before = h.shared.length;
  await assert.rejects(h.call("tv.add", num("leads"), askedBy(ADMIN.id)), /does not show this list/);
  await assert.rejects(h.call("tv.change", { id: note.id, ...num("leads") }, askedBy(ADMIN.id)), /does not show this list/);
  await h.call("tv.add", num("booked"), askedBy(ADMIN.id));
  await h.call("tv.remove", { id: calls.id }, askedBy(ADMIN.id));
  assert.equal(h.shared.length, before, "the lists are a person's to set");
});

test("an agent turns a TV off for the admin who asked it", async () => {
  const h = harness();
  const { code, secret } = await h.call("tv.code", {}, HOST);
  await h.call("tv.pair", { code });
  const [screen] = (await h.call("tv.screens", {}, askedBy(ADMIN.id))).screens;
  await h.call("tv.stop", { id: screen!.id }, askedBy(ADMIN.id));
  assert.equal((await h.call("tv.screen", { secret }, HOST)).state, "off");
});

test("the screen is headed by the company's name, and by Personal TV for somebody by themselves", async () => {
  assert.equal((await harness().call("tv.show", {})).place, "Northwind");
  assert.equal((await harness({ kind: "personal" }).call("tv.show", {})).place, "Personal TV");
});
