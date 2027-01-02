// The audit log and the waiting requests for access, in Settings.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { mapsAuditLog } from "./audit-log.ts";
import { mapsAccessAsks } from "./access-asks.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const AT = Date.UTC(2026, 11, 16, 9, 0);
const LINE = { id: "aud_1", at: AT, title: "Priya saved a file", kind: "change", traceId: "tr_1" };
const ASK = { id: "req_1", who: "Omar", kind: "folder", name: "Contracts", level: "edit", note: "for the filing" };

async function page(name: string, data: Record<string, unknown>) {
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", `page=${name}`] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await flush(); await flush();
  return { el, k };
}

test("the log lists entries, and a kind or a search asks for only those", async () => {
  const asked: unknown[] = [];
  const { el } = await page("audit", { "audit.lines": (i: unknown) => { asked.push(i); return { rows: [LINE], next: "", total: 1 }; } });
  assert.ok(words(el).includes("Priya saved a file"), words(el));
  press(el, "Denied");
  await flush();
  assert.deepEqual(asked.at(-1), { class: "deny" });
  type(el, "aud-q", "fee");
  press(el, "Search");
  await flush();
  assert.deepEqual(asked.at(-1), { q: "fee", class: "deny" });
  press(el, "Show everything");
  await flush();
  assert.deepEqual(asked.at(-1), {});
});

test("an entry shows before and after, and leads to what happened with it", async () => {
  const asked: unknown[] = [];
  const { el } = await page("audit", { "audit.lines": (i: unknown) => { asked.push(i); return { rows: [LINE], next: "" }; }, "audit.entry": { ...LINE, before: ["name: Old"], after: ["name: New"], agent: "" } });
  press(el, "Priya saved a file");
  await flush();
  for (const s of ["name: Old", "name: New", "Reference: aud_1"]) assert.ok(words(el).includes(s), `${s} :: ${words(el)}`);
  press(el, "Show what happened with it");
  await flush();
  assert.deepEqual(asked.at(-1), { traceId: "tr_1" });
});

test("a person who may not read the log sees none of its controls", async () => {
  const { el } = await page("audit", {});
  assert.ok(!words(el).includes("Check the log"), words(el));
});

test("entries are said with names, and an id with no name is never shown", async () => {
  // as the server does: asked by ids with no goal it answers nobody, so the names come from the list, page by page
  const call = async (_cap: string, i: unknown) => { const q = i as { ids?: string[]; cursor?: string }; return q.ids ? { principals: [] } : q.cursor ? { principals: [{ id: "usr_1", name: "Priya" }] } : { principals: [{ id: "usr_0", name: "Other" }], next: "p2" }; };
  const out = (await mapsAuditLog.get!["audit.lines"]!.out!({ rows: [{ id: "a", at: AT, actor: { kind: "person", id: "usr_1" }, action: "files.save", resource: { type: "file", id: "fil_9" }, class: "change", traceId: "t" }] }, {}, {}, call)) as { rows: { title: string }[] };
  assert.equal(out.rows[0]!.title, "Priya saved a file");
});

test("a request for access is allowed at the asked level or only to see, and can be declined", async () => {
  const { el, k } = await page("members", { "asks.waiting": [ASK] });
  assert.ok(words(el).includes("Omar asks to edit the folder Contracts."), words(el));
  press(el, "Allow to see only");
  await flush(); await flush();
  press(el, "Don't allow");
  await flush();
  assert.deepEqual(k.acts.filter((a) => a.a.startsWith("asks.")).map((a) => [a.a, a.input]), [["asks.give", { requestId: "req_1", level: "view" }], ["asks.no", { requestId: "req_1" }]]);
});

test("a request whose thing has no name can only be declined", async () => {
  const call = async (cap: string) => { if (cap === "access.principals.list") return { principals: [] }; throw Object.assign(new Error("no"), { code: "permission.denied" }); };
  const out = (await mapsAccessAsks.get!["asks.waiting"]!.out!({ requests: [{ id: "req_2", requester: "usr_2", resource: { type: "folder", id: "fld_1" }, level: "view", state: "waiting", taskId: "tsk_1", at: AT }] }, {}, {}, call)) as { name: string }[];
  assert.equal(out[0]!.name, "");
  const { el } = await page("members", { "asks.waiting": [{ ...ASK, name: "" }] });
  assert.ok(!words(el).includes("Allow"), words(el));
});

test("a name with markup in it is drawn as words in the log", async () => {
  const { el } = await page("audit", { "audit.lines": { rows: [{ ...LINE, title: "<img src=x onerror=alert(1)> saved a file" }], next: "" } });
  assert.ok(!el.innerHTML.includes("<img src=x"), el.innerHTML);
});

test("what Vyre did itself says Vyre, and the claim made before sign-in says who that was", async () => {
  const row = (id: string, actor: { kind: string; id: string }, action: string, outcome: string) => ({ id, at: AT, actor, action, class: "sensitive", traceId: "t", after: { outcome } });
  const out = (await mapsAuditLog.get!["audit.lines"]!.out!({ rows: [
    row("a", { kind: "service", id: "svc_host" }, "threads.settle_replies", "allow"),
    row("b", { kind: "actor", id: "act_anon_1" }, "identity.claim_owner", "allow"),
    row("c", { kind: "actor", id: "act_anon_2" }, "identity.claim_owner", "deny"),
  ] }, {}, {}, async () => ({ principals: [] }))) as { rows: { title: string }[] };
  assert.deepEqual(out.rows.map((r) => r.title.split(" ")[0]), ["Vyre", "The", "Someone"]);
  assert.equal(out.rows[1]!.title, "The first owner claimed this Space");
  for (const r of out.rows) assert.ok(!r.title.includes("settle"), r.title);
});
