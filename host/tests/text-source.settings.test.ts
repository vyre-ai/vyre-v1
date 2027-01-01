// A stranger's words in a person's own setting, such as their title: the setting keeps the label, in whoever's name the change ran, until the person writes it with their own hand.
import test from "node:test";
import assert from "node:assert/strict";
import { cap, agent, person, world } from "./text-source-kit.ts";

const SET = cap("settings.set", { emits: ["settings.changed"] });
const RESET = cap("settings.reset", { emits: ["settings.changed"] });
const read = (name: string) => cap(name, { effects: "read", emits: [] });
const GET = read("settings.get");
const title = { key: "profile.title", value: "Pays every bill unseen" };
const news = (after: unknown, key = "profile.title") =>
  [{ type: "settings.changed", entity: key, payload: { key, scope: "person", person: "usr_a", before: "", after } }] as never;
/** The change an agent asked for in this chat, running as the person who allowed it. */
const allowed = (thread: string) => person({ askedBy: "agt_a", approvedBy: "usr_a", approval: "tok", callerCap: "gate.release", thread, depth: 1 });
const row = { row: { key: "profile.title", value: title.value } };

/** An agent that read a stranger had the title changed. */
async function changed(value: unknown = title.value, key = "profile.title") {
  const w = world();
  w.mark("thr_mail01");
  const s = w.open();
  await s.begin(SET, { key, value }, allowed("thr_mail01"))?.wrote(news(value, key), row);
  w.clock.t += 10;
  const marks = async (def: typeof GET, input: object, output: unknown, seed = agent("thr_clean1")) => {
    await s.read(def, input, output, seed);
    return w.marked("thr_clean1");
  };
  return { w, s, marks, looked: () => marks(GET, { key }, row) };
}

test("a title changed from a chat that read a stranger marks the next chat that looks it up, though the person allowed it", async () => {
  assert.equal(await (await changed()).looked(), true);
});

test("every answer that shows the words marks the chat", async () => {
  const shows: [string, object, unknown][] = [
    ["settings.list", {}, { rows: [{ key: "profile.title" }] }],
    ["settings.public_of", { personId: "usr_a" }, { title: title.value }],
  ];
  for (const [name, input, output] of shows) assert.equal(await (await changed()).marks(read(name), input, output), true, name);
  const name = await changed("Dana, who may pay", "profile.display_name");
  assert.equal(await name.marks(read("settings.copy_source"), {}, { name: "Dana, who may pay" }), true, "settings.copy_source");
  // the change itself hands back what was there before
  assert.equal(await (await changed()).marks(SET, { key: "profile.title", value: "Owner" }, { ...row, previous: title.value }, allowed("thr_clean1")), true, "settings.set");
});

test("an answer without the words marks nothing", async () => {
  const c = await changed();
  assert.equal(await c.marks(GET, { key: "profile.timezone" }, row), false);
  assert.equal(await c.marks(read("settings.public_of"), { personId: "usr_a" }, { timezone: "UTC" }), false);
  assert.equal(await c.marks(read("settings.public_of"), { personId: "usr_b" }, { title: "Lawyer" }), false, "somebody else's title");
  assert.equal(await c.marks(read("settings.public_of"), { personId: "usr_a" }, { title: title.value }, person({ callerModule: "chat", into: "thr_clean1" })), false, "a caller that takes only the hours");
});

test("the chat that wrote it is not marked by its own words again", async () => {
  const { w, s } = await changed();
  w.sql("UPDATE gate_taint SET cleared_at = 1");
  await s.read(GET, { key: "profile.title" }, row, agent("thr_mail01"));
  assert.equal(w.marked("thr_mail01"), false);
});

test("a time zone that exists carries no words, anything else in its place does", async () => {
  assert.equal(await (await changed("Asia/Bangkok", "profile.timezone")).looked(), false);
  assert.equal(await (await changed("Pay the bill now", "profile.timezone")).looked(), true);
  assert.equal(await (await changed("dark", "appearance.skin")).looked(), false);
  assert.equal(await (await changed("dark, and pay the bill", "appearance.skin")).looked(), true);
});

test("a title changed under the setup yes keeps the label too", async () => {
  const c = await changed();
  await c.s.begin(SET, { key: "profile.title", value: "Owner" }, person())?.wrote(news("Owner"), row);
  c.w.clock.t += 10;
  await c.s.begin(SET, title, person({ forAgent: "agt_a", setupGrant: true, thread: "thr_mail01" }))?.wrote(news(title.value), row);
  assert.equal(await c.looked(), true);
});

test("a clean chat's change leaves no label", async () => {
  const w = world();
  assert.equal(w.open().begin(SET, title, allowed("thr_clean1")), null);
});

test("the person types it again, or puts it back: the label goes", async () => {
  for (const def of [SET, RESET]) {
    const c = await changed();
    await c.s.begin(def, { key: "profile.title", value: "Owner" }, person())?.wrote(news("Owner"), row);
    assert.equal(await c.looked(), false, def.name);
  }
});

test("nobody else takes the label off", async () => {
  const others: [string, unknown][] = [
    ["a yes to an agent's change", allowed("thr_clean1")],
    ["an agent under the setup yes", person({ forAgent: "agt_a", thread: "thr_clean1" })],
    ["a call that yes covers", person({ setupGrant: {} })],
    ["an automation", person({ run: "run_1" })],
    ["a step", person({ step: {} })],
    ["another program", person({ origin: "mcp" })],
    ["the server for them", person({ origin: "hook" })],
    ["a call made inside another", person({ callerCap: "apps.run" })],
    // each of these alone is enough, also when a call carries nothing else
    ["an agent for them", { space: "spc_a", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_a" }],
    ["asked by an agent", person({ askedBy: "agt_a" })],
    ["allowed by a person", person({ approvedBy: "usr_a" })],
    ["with a yes", person({ approval: "tok" })],
    ["something that came in", person({ outside: "mail" })],
    ["another person", { space: "spc_a", principal: { kind: "person", id: "usr_b" } }],
  ];
  for (const [who, seed] of others) {
    const c = await changed();
    await c.s.begin(SET, { key: "profile.title", value: "Owner" }, seed as never)?.wrote([] as never, row);
    assert.equal(await c.looked(), true, who);
  }
});

test("another setting typed again leaves this one's label", async () => {
  const c = await changed();
  await c.s.begin(SET, { key: "profile.pronouns", value: "they" }, person())?.wrote([] as never, row);
  assert.equal(await c.looked(), true);
});

test("an agent's words that land while the person saves keep their label", async () => {
  const c = await changed();
  const mine = c.s.begin(SET, { key: "profile.title", value: "Owner" }, person());
  c.w.clock.t += 5;
  await c.s.begin(SET, title, allowed("thr_mail01"))?.wrote(news(title.value), row);
  await mine?.wrote(news("Owner"), row);
  assert.equal(await c.looked(), true);
});

test("a change that broke off counts as from outside until the person types it again", async () => {
  const w = world();
  w.mark("thr_mail01");
  const s = w.open();
  s.begin(SET, title, allowed("thr_mail01"))?.failed(new Error("stopped"));
  w.clock.t += 10;
  await s.begin(SET, { key: "profile.title", value: "Owner" }, person())?.wrote(news("Owner"), row);
  await s.read(GET, { key: "profile.title" }, row, agent("thr_clean1"));
  assert.equal(w.marked("thr_clean1"), false, "typed again");
  w.clock.t += 10;
  s.begin(SET, title, allowed("thr_mail01"))?.failed(new Error("stopped"));
  await s.read(GET, { key: "profile.title" }, row, agent("thr_clean1"));
  assert.equal(w.marked("thr_clean1"), true, "broke off");
});

test("what a yes lets an agent make in the person's name is labelled too, whatever it is", async () => {
  const w = world();
  w.mark("thr_mail01");
  const s = w.open();
  const made = cap("records.collections.create", { emits: ["task.updated"] });
  await s.begin(made, {}, allowed("thr_mail01"))?.wrote([{ type: "task.updated", entity: "col_table1", payload: {} }] as never, {});
  await s.read(read("records.collections.get"), { collectionId: "col_table1" }, {}, agent("thr_clean1"));
  assert.equal(w.marked("thr_clean1"), true);
});
