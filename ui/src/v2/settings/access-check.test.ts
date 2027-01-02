// Rights: Check access, exceptions and access reviews are shown to somebody the server lets read them and to nobody else, and never with a name the server did not give.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { mapsAccessCheck } from "./access-check.ts";
import { fakeCtx, fakeEl, flush, press, pressables, type, words } from "./test-dom.ts";

const AT = Date.UTC(2026, 11, 16, 9, 0);
const PEOPLE = [
  { id: "usr_1", name: "Priya", kind: "person", active: true, roles: ["rol_member"] },
  { id: "usr_0", name: "Olive", kind: "person", active: true, roles: ["rol_owner"] },
  { id: "agt_1", name: "Scout", kind: "agent", active: true, roles: [] },
];
const EXC = { id: "exc_1", who: "Priya", group: false, perms: ["files.delete"], own: [], area: "", effect: "deny", until: 0, why: "leaving", by: "Olive", at: AT };
const REVIEW = { id: "rvw_1", open: true, openedAt: AT, items: 2, decided: 0 };
const LINES = [
  { id: "gra_1", who: "Priya", kind: "folder", thing: "Contracts", level: "edit", decision: "", lastUsedAt: 0, endsAt: 0 },
  { id: "gra_2", who: "Priya", kind: "folder", thing: "", level: "view", decision: "", lastUsedAt: 0, endsAt: 0 },
];
const ALLOWED = {
  "chk.exceptions": [EXC], "chk.groups": [{ id: "grp_1", name: "Finance" }], "chk.reviews": [REVIEW], "chk.review": { review: REVIEW, lines: LINES },
  "chk.people": PEOPLE, "chk.things": [{ id: "fld_1", name: "Contracts" }],
};

async function settle(): Promise<void> { for (let i = 0; i < 6; i++) await flush(); }
async function page(data: Record<string, unknown>) {
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=permissions"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  const go = async (what: string, nth = 0) => { press(el, what, nth); await settle(); };
  const open = async (slot: string) => {
    const b = pressables(el).filter((x) => x.dataset.a === "chk-open").findIndex((x) => x.dataset.id === slot);
    await go("chk-open", b);
  };
  const mine = () => k.acts.filter((a) => a.a.startsWith("chk.")).map((a) => [a.a, a.input] as const);
  return { el, k, go, open, mine };
}
const has = (el: ReturnType<typeof fakeEl>, action: string) => pressables(el).some((b) => b.dataset.a === action);

test("somebody refused the lists sees none of it and is asked nothing more", async () => {
  let more = 0;
  const { el } = await page({ "chk.people": () => { more++; return PEOPLE; }, "chk.things": () => { more++; return []; } });
  for (const a of ["chk-go", "chk-ex-add", "chk-rv-start"]) assert.ok(!has(el, a), a);
  assert.equal(more, 0);
});

test("somebody allowed checks a person against a thing, and an agent only with who it works for", async () => {
  const asked: unknown[] = [];
  const { el, go, open } = await page({ ...ALLOWED, "chk.check": (i: unknown) => { asked.push(i); return { decision: { effect: "deny", reason: "no_grant", steps: [{ ok: false, text: "step-one" }], decisionId: "d" } }; } });
  await open("who"); await go("Scout");
  await open("thing"); await go("Contracts");
  await go("chk-go");
  assert.equal(asked.length, 0);
  await open("for"); await go("Priya");
  await go("chk-go");
  assert.deepEqual(asked, [{ principal: { kind: "agent", id: "agt_1" }, actingFor: { kind: "person", id: "usr_1" }, resource: { type: "folder", id: "fld_1" }, action: { level: "view" } }]);
  assert.ok(words(el).includes("step-one"), words(el));
});

test("an exception is added for a person who is not an Owner, and removed only after a second press", async () => {
  const { el, go, open, mine } = await page(ALLOWED);
  await go("chk-ex-add");
  await open("exwho");
  assert.ok(!pressables(el).some((b) => b.textContent === "Olive"), "an Owner is not offered");
  await go("Priya");
  await open("exwhat"); type(el, "chk-q", "All of Files"); await go("chk-find"); await go("All of Files");
  type(el, "chk-why", "audit");
  await go("chk-ex-save");
  const [name, input] = mine()[0]!;
  assert.equal(name, "chk.set");
  assert.deepEqual({ ...(input as object), idempotencyKey: "" }, { subject: { kind: "person", id: "usr_1" }, area: "files", effect: "deny", why: "audit", idempotencyKey: "" });
  await go("chk-ex-ask");
  assert.equal(mine().length, 1);
  await go("chk-ex-remove");
  assert.deepEqual(mine()[1], ["chk.remove", { exceptionId: "exc_1" }]);
});

test("a review is started, a named grant can be kept, an unnamed one only removed, and closing asks first", async () => {
  const { el, go, mine } = await page(ALLOWED);
  await go("chk-rv-start");
  assert.equal(mine()[0]![0], "chk.start");
  await go("chk-rv-open");
  assert.equal(pressables(el).filter((b) => b.dataset.a === "chk-rv-keep").length, 1);
  await go("chk-rv-keep");
  await go("chk-rv-drop", 1);
  assert.equal(mine().length, 2);
  await go("chk-rv-remove");
  await go("Close review");
  assert.equal(mine().length, 3);
  await go("chk-rv-close");
  assert.deepEqual(mine().slice(1), [["chk.decide", { reviewId: "rvw_1", grantId: "gra_1", decision: "keep" }], ["chk.decide", { reviewId: "rvw_1", grantId: "gra_2", decision: "remove" }], ["chk.close", { reviewId: "rvw_1" }]]);
});

test("an action that waits for approval says so and is not sent twice", async () => {
  const { el, k, go } = await page(ALLOWED);
  let sent = 0;
  k.ctx.data.act = async () => { sent++; return { status: "held" }; };
  const before = words(el);
  await go("chk-rv-start");
  assert.equal(sent, 1);
  assert.notEqual(words(el), before);
});

test("a name or title the server did not give is never carried to the screen", async () => {
  const out = (cap: string, a: unknown, call?: (c: string, i: unknown) => Promise<unknown>) => mapsAccessCheck.get![cap]!.out!(a, {}, {}, call as never);
  const exc = (await out("chk.exceptions", { exceptions: [{ exceptionId: "exc_2", subject: { kind: "person", id: "usr_9", name: "usr_9" }, perms: [], effect: "deny", by: { id: "usr_8", name: "usr_8" }, at: AT }] })) as { who: string; by: string }[];
  assert.deepEqual([exc[0]!.who, exc[0]!.by], ["", ""]);
  assert.deepEqual(await out("chk.things", { rows: [{ id: "fld_1", title: "fld_1" }, { id: "fld_2", title: "Deals" }] }), [{ id: "fld_2", name: "Deals" }]);
  const call = async (cap: string, i: unknown) => {
    if (cap === "access.principals.list") return { principals: [{ id: "usr_1", name: "Priya" }] };
    if ((i as { folderId?: string }).folderId === "fld_2") return { folder: { name: "Deals" } };
    throw new Error("refused");
  };
  const grant = (id: string, folder: string, who: string) => ({ grant: { id, subject: { kind: "person", id: who }, resource: { type: "folder", id: folder }, level: "view", conditions: {} } });
  const got = (await out("chk.review", { review: { id: "rvw_1", state: "open" }, items: [grant("gra_1", "fld_2", "usr_1"), grant("gra_2", "fld_3", "usr_7")] }, call)) as { lines: { who: string; thing: string }[] };
  assert.deepEqual(got.lines.map((l) => [l.who, l.thing]), [["Priya", "Deals"], ["", ""]]);
});
