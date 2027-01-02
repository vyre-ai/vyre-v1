// Record types and labels: what an admin sees, and what create, delete and label send.
import type { Dyn } from "./dyn.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };

async function page(at: string, permissions = ["schema.manage"], refuse?: () => Promise<never>) {
  const el = fakeEl();
  const k = fakeCtx({
    "settings.whoami": { roles: ["Owner"], permissions },
    "settings.people": { principals: [] },
    "rtype.list": { types: [{ key: "deal", title: "Deal <b>", system: false }, { key: "contact", title: "Contact", system: true }] },
    "dlab.types": { types: [{ key: "deal", title: "Deal" }] },
    "dlab.labels": { labels: [{ label: "internal" }, { label: "secret" }] },
    "dlab.items": { rows: [{ id: "prj_1", title: "Move office" }] },
  }, { view: "settings", start: ["still", `page=${at}`] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  const done: { a: string; i: Dyn }[] = [];
  (k.ctx.data as { act: unknown }).act = async (a: string, i: Dyn) => {
    done.push({ a, i });
    if (refuse) return refuse();
    if (a === "rtype.diff") return { previewToken: "pv", items: [{ itemKey: "k1", summary: "Delete Deal", destructive: i.ops[0].op === "type.drop", affectedRows: 3 }], problems: [] };
    if (a === "dlab.scan") return { suggestions: [{ field: "card", kind: "card", matches: 2, suggestedLabel: "secret", seal: true }] };
    return {};
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  const acted = (a: string) => done.filter((x) => x.a === a).map((x) => x.i);
  const go = async (a: string, nth = 0) => { press(el, a, nth); await settle(); };
  return { el, acted, go, text: () => words(el) };
}

test("record types: own ones listed, delete asks first and confirms exactly what was shown", async () => {
  const p = await page("general");
  assert.match(p.text(), /Record types/);
  assert.doesNotMatch(p.text(), /Contact/);
  await p.go("rtype-ask");
  assert.match(p.text(), /3 records/);
  assert.equal(p.acted("rtype.apply").length, 0);
  await p.go("rtype-drop");
  assert.deepEqual(p.acted("rtype.apply")[0].confirm, ["k1"]);
  assert.equal(p.acted("rtype.apply")[0].previewToken, "pv");
  type(p.el, "rtype-name", "Site visit");
  await p.go("rtype-create");
  assert.equal(p.acted("rtype.apply")[1].ops[0].type, "site_visit");
});

test("labels: a project is labelled, and a scan labels the field it found", async () => {
  const p = await page("permissions");
  await p.go("Give something a label");
  await p.go("Project");
  await p.go("Move office");
  await p.go("Secret");
  assert.deepEqual(p.acted("dlab.set")[0], { resource: { type: "project", id: "prj_1" }, label: "secret" });
  await p.go("Scan for sensitive data");
  await p.go("Deal");
  await p.go("dlab-apply");
  assert.deepEqual(p.acted("dlab.type")[0], { type: "deal", field: "card", label: "secret" });
});

test("no schema.manage: neither block shows", async () => {
  assert.doesNotMatch((await page("general", [])).text(), /Record types/);
  assert.doesNotMatch((await page("permissions", [])).text(), /Sensitive data/);
});

test("a refusal from the server is drawn as words, never as markup", async () => {
  const bad = "No field named <img src=x onerror=alert(1)>";
  const refuse = async () => { throw Object.assign(new Error(bad), { sentence: bad, code: "validation.bad" }); };
  for (const [at, presses] of [["general", ["rtype-ask"]], ["permissions", ["Give something a label", "Project", "Move office", "Secret"]]] as const) {
    const p = await page(at, ["schema.manage"], refuse);
    for (const a of presses) await p.go(a);
    assert.ok(p.text().includes("No field named"), p.text());
    assert.ok(!p.el.innerHTML.includes("<img"), at);
  }
});
