// The rules that do not need a booted daemon: drafts belong to their person, only their own press changes anything, only who manages the Space publishes, and a page that does not hold together is refused.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, ADMIN, BO, GUEST } from "../fixtures/harness.ts";

const item = (name: string, o: Record<string, unknown> = {}) => ({ name, x: 10, y: 20, size: 40, ...o });
const page = (...names: string[]) => ({ items: names.map((n) => item(n)), links: [] });

test("an empty Dashboard says so, with who may publish and the company's time zone", async () => {
  const h = harness();
  assert.deepEqual(await h.call("dashboard.get", {}, BO), { mine: false, canPublish: false, zone: "Asia/Bangkok" });
  assert.equal((await h.call("dashboard.get", {}, ADMIN)).canPublish, true);
});

test("a time zone that is missing or not real reads as UTC", async () => {
  for (const zone of [undefined, "Mars/Olympus"])
    assert.equal((await harness({ zone }).call("dashboard.get", {}, BO)).zone, "UTC");
});

test("a draft is seen by its person only, not by an admin and not by an agent working for them", async () => {
  const h = harness();
  await h.call("dashboard.save", { page: page("Booked call") }, BO);
  const mine = await h.call("dashboard.get", {}, BO);
  assert.deepEqual([mine.mine, mine.page], [true, page("Booked call")]);
  for (const who of [ADMIN, { id: "agt_one", kind: "agent" as const, actingFor: BO.id }, { ...BO, actingFor: ADMIN.id }, { ...BO, kind: "agent" as const }]) {
    const other = await h.call("dashboard.get", {}, who);
    assert.deepEqual([other.mine, other.page], [false, undefined], JSON.stringify(who));
  }
});

test("only the person's own press saves, discards or publishes", async () => {
  const h = harness();
  await h.call("dashboard.save", { page: page("Kept") }, ADMIN);
  for (const who of [
    { id: "agt_one", kind: "agent" as const, actingFor: ADMIN.id },
    { ...ADMIN, actingFor: BO.id },
    { ...ADMIN, origin: "mcp" },
    { ...ADMIN, origin: "automation" },
  ]) {
    await assert.rejects(h.call("dashboard.save", { page: page("Swapped") }, who), /Only you/);
    await assert.rejects(h.call("dashboard.discard", {}, who), /Only you/);
    await assert.rejects(h.call("dashboard.publish", {}, who), /Only you/);
  }
  assert.deepEqual((await h.call("dashboard.get", {}, ADMIN)).page, page("Kept"));
  assert.equal(h.sharedRows(), 0);
});

test("only who manages the Space publishes", async () => {
  const h = harness();
  await h.call("dashboard.save", { page: page("Mine") }, BO);
  await assert.rejects(h.call("dashboard.publish", {}, BO), /Only an admin/);
  assert.equal(h.sharedRows(), 0);
  assert.equal(h.events.length, 0);
});

test("publishing makes the draft everyone's, drops it, keeps earlier versions and says so once", async () => {
  const h = harness();
  await assert.rejects(h.call("dashboard.publish", {}, ADMIN), /nothing to publish/i);
  await h.call("dashboard.save", { page: page("One") }, ADMIN);
  await h.call("dashboard.publish", {}, ADMIN);
  const after = await h.call("dashboard.get", {}, ADMIN);
  assert.deepEqual([after.mine, after.page], [false, page("One")]);
  assert.deepEqual((await h.call("dashboard.get", {}, BO)).page, page("One"));
  await h.call("dashboard.save", { page: page("Two") }, ADMIN);
  await h.call("dashboard.publish", {}, ADMIN);
  assert.deepEqual((await h.call("dashboard.get", {}, BO)).page, page("Two"));
  assert.equal(h.sharedRows(), 2);
  assert.deepEqual(
    h.events.map((e) => [e.name, e.payload]),
    [
      ["dashboard.published", { page: "dashboard", version: 1 }],
      ["dashboard.published", { page: "dashboard", version: 2 }],
    ],
  );
});

test("discarding drops only your own draft and brings the shared page back", async () => {
  const h = harness();
  await h.call("dashboard.save", { page: page("Shared") }, ADMIN);
  await h.call("dashboard.publish", {}, ADMIN);
  await h.call("dashboard.save", { page: page("Bo's") }, BO);
  await h.call("dashboard.save", { page: page("Admin's") }, ADMIN);
  await h.call("dashboard.discard", {}, BO);
  assert.deepEqual((await h.call("dashboard.get", {}, BO)).page, page("Shared"));
  assert.deepEqual((await h.call("dashboard.get", {}, ADMIN)).page, page("Admin's"));
});

test("the same number twice, a link to nothing and a blank name are refused, and nothing is stored", async () => {
  const h = harness();
  const link = (from: string, to: string) => ({ from, to, verb: "" });
  for (const [bad, why] of [
    [page("Booked call", "  booked   CALL "), /twice/],
    [{ items: [item("A")], links: [link("A", "B")] }, /not on the page/],
    [{ items: [item("A")], links: [link("B", "A")] }, /not on the page/],
    [page("   "), /needs a name/],
  ] as const)
    await assert.rejects(h.call("dashboard.save", { page: bad }, BO), why);
  assert.equal((await h.call("dashboard.get", {}, BO)).page, undefined);
});

test("a link that names a number in other letters or spacing is stored under the number's own name", async () => {
  const h = harness();
  await h.call("dashboard.save", { page: { items: [item("Booked call"), item("Fees")], links: [{ from: "booked  CALL", to: "fees", verb: "brings" }] } }, BO);
  assert.deepEqual((await h.call("dashboard.get", {}, BO)).page?.links, [{ from: "Booked call", to: "Fees", verb: "brings" }]);
});

test("the limits of a page hold", async () => {
  const h = harness();
  const many = (n: number) => Array.from({ length: n }, (_, i) => item(`n${i}`));
  const links = (n: number) => Array.from({ length: n }, () => ({ from: "A", to: "B", verb: "" }));
  const one = (o: Record<string, unknown>) => ({ items: [item("A", o)], links: [] });
  for (const bad of [
    { items: many(61), links: [] },
    { items: [item("A"), item("B")], links: links(121) },
    one({ name: "" }),
    one({ name: "n".repeat(61) }),
    one({ x: -1 }),
    one({ x: 101 }),
    one({ y: -1 }),
    one({ y: 101 }),
    one({ size: 27 }),
    one({ size: 85 }),
    one({ size: 40.5 }),
    { items: [item("A"), item("B")], links: [{ from: "A", to: "B", verb: "v".repeat(41) }] },
  ])
    await assert.rejects(h.call("dashboard.save", { page: bad }, BO), /invalid/, JSON.stringify(bad).slice(0, 120));
  await assert.rejects(h.call("dashboard.save", { page: { items: [item("A")], links: [{ from: "A", to: " a", verb: "" }] } }, BO), /joined to itself/);
  await h.call("dashboard.save", { page: { items: many(60), links: [] } }, BO);
  await h.call("dashboard.save", { page: { items: [item("A", { x: 0, y: 100, size: 28 }), item("B")], links: links(120) } }, BO);
});

test("a guest, and an agent working for one, get no Dashboard", async () => {
  const h = harness();
  await assert.rejects(h.call("dashboard.get", {}, GUEST), /people who work here/);
  await assert.rejects(h.call("dashboard.get", {}, { id: "agt_1", kind: "agent", actingFor: GUEST.id }), /people who work here/);
  await assert.rejects(h.call("dashboard.save", { page: { items: [], links: [] } }, GUEST), /people who work here/);
});

const askedBy = (person: string) => ({ id: "agt_one", kind: "agent" as const, actingFor: person, asked: person });
const onePage = { items: [{ name: "Leads", x: 0, y: 0, size: 40 }], links: [] };

test("an agent changes and publishes the draft of the person who asked it, naming the draft it saw", async () => {
  const h = harness();
  const saved = await h.call("dashboard.save", { page: onePage }, askedBy(ADMIN.id));
  assert.equal((await h.call("dashboard.get", {}, ADMIN)).mine, true);
  assert.equal((await h.call("dashboard.get", {}, askedBy(ADMIN.id))).draftAt, saved.draftAt);
  await assert.rejects(h.call("dashboard.publish", {}, askedBy(ADMIN.id)), /Read it again/);
  await assert.rejects(h.call("dashboard.publish", { draftAt: saved.draftAt! - 1 }, askedBy(ADMIN.id)), /Read it again/);
  await h.call("dashboard.publish", { draftAt: saved.draftAt }, askedBy(ADMIN.id));
  assert.equal(h.sharedRows(), 1);
});

test("the screen's own publish of a draft that changed since it was shown is refused", async () => {
  const h = harness();
  const shown = await h.call("dashboard.save", { page: onePage }, ADMIN);
  await h.call("dashboard.save", { page: onePage }, askedBy(ADMIN.id));
  await assert.rejects(h.call("dashboard.publish", { draftAt: shown.draftAt! - 1 }, ADMIN), /Read it again/);
  assert.equal(h.sharedRows(), 0);
});

test("an agent asked by a member publishes nothing", async () => {
  const h = harness();
  const saved = await h.call("dashboard.save", { page: onePage }, askedBy(BO.id));
  await assert.rejects(h.call("dashboard.publish", { draftAt: saved.draftAt }, askedBy(BO.id)), /Only an admin/);
});

test("in a chat somebody else reads, an agent does not read out its person's draft", async () => {
  const h = harness();
  await h.call("dashboard.save", { page: onePage }, ADMIN);
  const got = await h.call("dashboard.get", {}, { ...askedBy(ADMIN.id), alsoReading: [BO.id] });
  assert.equal(got.mine, false);
  assert.equal(got.page, undefined);
});

test("places on the map are kept once each, and a person is handed only the places of lists they may open", async () => {
  const h = harness();
  const places = [{ list: "customer", x: 20, y: 30 }, { list: "salary", x: 60, y: 30 }];
  await h.call("dashboard.save", { page: { ...page("Kept"), places } }, ADMIN);
  await h.call("dashboard.publish", {}, ADMIN);
  assert.deepEqual((await h.call("dashboard.get", {}, ADMIN)).page?.places, places);
  assert.deepEqual((await h.call("dashboard.get", {}, BO)).page?.places, [places[0]]);
  await assert.rejects(h.call("dashboard.save", { page: { ...page("Kept"), places: [places[0], places[0]] } }, ADMIN), /on the map twice/);
});

test("an answer about a connected app is kept for that person only, and an agent can not give it for them", async () => {
  const h = harness();
  await h.call("dashboard.answer", { connectionId: "con_1" }, BO);
  await h.call("dashboard.answer", { connectionId: "con_1" }, BO);
  assert.deepEqual((await h.call("dashboard.get", {}, BO) as { answered?: string[] }).answered, ["con_1"]);
  assert.equal((await h.call("dashboard.get", {}, ADMIN) as { answered?: string[] }).answered, undefined);
  await assert.rejects(h.call("dashboard.answer", { connectionId: "con_2" }, { id: "agt_one", kind: "agent", actingFor: BO.id }));
});
