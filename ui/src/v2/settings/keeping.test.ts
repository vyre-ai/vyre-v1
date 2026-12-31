// How long things are kept, legal holds, erasing a person and starting fresh, on the Storage and backup page: what is shown to whom, and that nothing is deleted without the second press.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { keptFor } from "./keeping.ts";
import { maps } from "./live.ts";
import { fakeCtx, fakeEl, flush, manualClock, press, type as typeIn, words } from "./test-dom.ts";

const OWNER = { "settings.whoami": { principal: { id: "per_1" } }, "settings.space-owner": { space: { owner: "per_1", name: "Northwind" } } };
const KINDS = { kinds: [{ key: "records", title: "Records", value: "forever", default: "forever", perRecordType: {} }, { key: "call_recordings", title: "Call recordings", value: "90d", default: "90d" }] };
const HOLDS = { holds: [{ target: { kind: "file", id: "fil_1" }, title: "contract.pdf", reason: "the Acme dispute", by: "per_1", at: 1 }] };
const FOUND = { findingId: "fnd_1", expiresAt: Date.UTC(2100, 0, 1), groups: [{ kind: "records", count: 3, onHold: 0, samples: [{ type: "contact", id: "r1", title: "Sam Lee" }] }, { kind: "mail", count: 2, onHold: 0, samples: [] }, { kind: "calls", count: 0, onHold: 0, samples: [] }] };
const FRESH = { space: "spc_1", agents: { go: 2, assistants: 1, inTrash: 0 }, chat: { chats: 4, channels: 1, messages: 9 }, memory: { stay: 0, go: 0, moveOut: 0 }, computers: { folders: 0, people: 0 }, filesGo: 0, files: [] };

async function storage(data: Record<string, unknown>, act: (a: string, input: unknown) => unknown = () => ({})) {
  const el = fakeEl(), clock = manualClock();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=storage"], clock });
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); return act(a, input); };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush(); await flush();
  const settle = async () => { await flush(); await flush(); };
  const type = (name: string, value: string) => typeIn(el, name, value);
  const sent = (a: string) => k.acts.filter((x) => x.a === a).map((x) => x.input);
  return { el, k, clock, settle, type, sent };
}

test("a keep-for time is told in words", () => {
  assert.equal(keptFor("90d"), "90 days");
  assert.equal(keptFor("1y"), "1 year");
  assert.equal(keptFor("forever"), "forever");
  assert.equal(keptFor("14d+daily90d"), "all for 14 days, then daily for 90 days");
  assert.equal(keptFor("nonsense"), "by a custom rule");
});

test("a person the server lets read none of it sees none of it", async () => {
  const { el } = await storage({});
  for (const title of ["How long things are kept", "Legal holds", "Erase a person", "Start fresh"]) assert.ok(!words(el).includes(title), words(el));
});

test("a keep-for time changes only after it was reviewed", async () => {
  const { el, settle, type, sent } = await storage({ "settings.retention": KINDS });
  assert.ok(words(el).includes("Call recordings: 90 days."), words(el));
  press(el, "kp-open", 1);
  type("kpn", "30");
  press(el, "Review");
  assert.ok(words(el).includes("kept 90 days now, 30 days after this."), words(el));
  assert.equal(sent("settings.retention-set").length, 0);
  press(el, "Apply");
  await settle();
  assert.deepEqual(sent("settings.retention-set"), [{ kind: "call_recordings", value: "30d" }]);
});

test("a hold is released only after the question", async () => {
  const { el, settle, sent } = await storage({ "settings.holds": HOLDS });
  assert.ok(words(el).includes("contract.pdf (file): the Acme dispute."), words(el));
  press(el, "Release");
  assert.equal(sent("settings.hold-release").length, 0);
  press(el, "Release it");
  await settle();
  assert.deepEqual(sent("settings.hold-release"), [{ target: { kind: "file", id: "fil_1" } }]);
});

test("erasing a person shows what was found and deletes only what was left ticked, on the second press", async () => {
  const { el, settle, type, sent } = await storage({ ...OWNER, "settings.erasures": { erasures: [] } }, (a) => (a === "settings.erase-find" ? FOUND : { runId: "run_1" }));
  type("wpemail", "sam@example.com");
  press(el, "Find their data");
  await settle();
  assert.ok(words(el).includes("Records: 3. Sam Lee"), words(el));
  assert.ok(!words(el).includes("Calls:"), words(el));
  press(el, "wp-tick", 1);
  press(el, "Review");
  assert.ok(words(el).includes("Delete 3 things about sam@example.com for good?"), words(el));
  assert.equal(sent("settings.erase-apply").length, 0);
  press(el, "Delete 3 things");
  await settle();
  const [applied] = sent("settings.erase-apply") as { findingId: string; include: string[]; idempotencyKey: string }[];
  assert.equal(applied!.findingId, "fnd_1");
  assert.deepEqual(applied!.include, ["records"]);
  assert.ok(applied!.idempotencyKey);
});

test("an answer that comes after the name was changed is thrown away", async () => {
  let answer: (v: unknown) => void = () => {};
  const { el, settle, type, sent } = await storage({ ...OWNER, "settings.erasures": { erasures: [] } }, () => new Promise((r) => { answer = r; }));
  type("wpname", "John Carter");
  press(el, "Find their data");
  type("wpname", "Jane Miller");
  answer(FOUND);
  await settle();
  assert.ok(!words(el).includes("Records: 3"), words(el));
  assert.ok(words(el).includes("The details changed while looking."), words(el));
  assert.equal(sent("settings.erase-apply").length, 0);
});

test("a company name with marks in it stays text in the start fresh box", async () => {
  const name = `Acme "HK"><img src=x>`;
  const { el, settle } = await storage({ ...OWNER, "settings.space-owner": { space: { owner: "per_1", name } }, "settings.fresh-preview": FRESH });
  press(el, "See what would go");
  await settle();
  assert.ok(el.innerHTML.includes(`placeholder="Acme &quot;HK&quot;&gt;&lt;img src=x&gt;"`), el.innerHTML);
  assert.ok(!el.innerHTML.includes("<img src=x>"), el.innerHTML);
});

test("start fresh is the owner's, and runs only with the company name typed", async () => {
  const other = await storage({ ...OWNER, "settings.space-owner": { space: { owner: "per_2", name: "Northwind" } }, "settings.fresh-preview": FRESH });
  assert.ok(!words(other.el).includes("Start fresh"), words(other.el));
  const { el, settle, type, sent } = await storage({ ...OWNER, "settings.fresh-preview": FRESH });
  press(el, "See what would go");
  await settle();
  assert.ok(words(el).includes("2 agents (1 of them Assistants), 4 chats and 1 channel with 9 messages"), words(el));
  press(el, "Start fresh");
  await settle();
  assert.equal(sent("settings.fresh-run").length, 0);
  assert.ok(words(el).includes("Type Northwind exactly."), words(el));
  type("wptyped", "Northwind");
  press(el, "Start fresh");
  await settle();
  assert.deepEqual(sent("settings.fresh-run"), [{ space: "spc_1", confirm: true }]);
});

test("every read and action of these parts has a live call behind it", () => {
  const names = ["retention", "retention-jobs", "record-types", "holds", "search", "folder-search", "erasures", "run", "fresh-preview"];
  const acts = ["retention-set", "retention-reset", "retention-run", "hold-place", "hold-release", "erase-find", "erase-apply", "fresh-run"];
  for (const n of names) assert.ok(maps.get?.[`settings.${n}`], n);
  for (const n of acts) assert.ok(maps.act?.[`settings.${n}`], n);
});
