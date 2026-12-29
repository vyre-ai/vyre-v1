// A real Space: the Library says no number, age or header it did not read. Live maps, a fake client that answers.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps } from "./live.ts";
import { loadLibrary } from "./load.ts";
import { alsoHere, countLine, nothing, streamHead } from "./sentence.ts";
import { age } from "./bits.ts";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, type FakeEl } from "../settings/test-dom.ts";

const words = (h: string): string => h.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
const load = async (answers: Record<string, unknown>) => {
  const clock = createTestClock();
  const client = { call: async (cap: string) => { if (cap in answers) return answers[cap]; throw new Error("no " + cap); } };
  const data = createLiveProvider(client, maps, clock);
  return loadLibrary({ data, now: () => clock.now() } as unknown as SurfaceCtx);
};
const SPACE = {
  "schema.types.list": { types: [{ key: "company", plural: "Companies", rowCount: 3 }] },
  "meetings.list": { meetings: [{ id: "m1", title: "Kickoff", startsAt: 5, status: "canceled" }, { id: "m2", title: "Weekly", startsAt: 5, status: "live" }] },
  "automations.templates.list": { templates: [{ key: "t1", title: "Chase invoices" }] },
  "files.list": { files: [], total: 12 },
  "mounts.list": { mounts: [] },
  "files.recent": { files: [{ fileId: "f1", name: "Plan.pdf", updatedAt: 1 }] },
};

test("a table, a template and a call that has not ended have no age: nothing says Yesterday or Now", async () => {
  const r = await load(SPACE);
  for (const it of [...r.index.tables, ...r.index.templates, ...r.index.calls]) assert.equal(age(it.m), "", it.name);
  assert.deepEqual(r.index.calls.map((c) => c.where), ["Canceled", "Live now"]);
});

test("the counted sentence leaves out what was never read, with no 0 apps and no 0 keys", async () => {
  const r = await load(SPACE);
  for (const narrow of [false, true]) {
    const s = words(countLine(r.counts, narrow, null));
    assert.doesNotMatch(s, /apps?\b|keys?\b|logins|skills?|automations?\b(?! template)| 0 /, s);
    assert.match(s, /12 files/);
    assert.match(s, /1 table\b/);
    assert.match(s, /2 calls/);
  }
  assert.doesNotMatch(words(countLine(r.counts, false, null)), /0 places|connector/);
  const also = words(alsoHere(r.counts));
  assert.doesNotMatch(also, /session|email design|document/, also);
  assert.match(also, /1 automation template/);
});

test("with nothing readable the Library counts nothing at all", async () => {
  const r = await load({});
  for (const narrow of [false, true]) assert.equal(words(countLine(r.counts, narrow, null)), "Nothing can be counted here.");
  assert.equal(alsoHere(r.counts), "");
});

test("a kind that was not read is not said to be empty", async () => {
  const r = await load(SPACE);
  assert.match(nothing("vault", r.unlisted), /can not be listed here/);
  assert.match(nothing("calls", r.unlisted), /No calls yet/);
});

test("recent files are not headed Touched today", async () => {
  const r = await load(SPACE);
  assert.equal(streamHead(r.touched), "");
});

test("a template offers no Fill from a record when no record was read", async () => {
  (globalThis as { MutationObserver?: unknown }).MutationObserver ??= class { observe() {} disconnect() {} };
  const clock = createTestClock();
  const client = { call: async (cap: string) => { if (cap === "documents.templates.list") return { templates: [{ fileId: "d1", name: "Offer letter", fields: 2, updatedAt: 1 }] }; throw new Error("no " + cap); } };
  const el = Object.assign(fakeEl(), { clientWidth: 900, removeAttribute: () => undefined });
  const nodes: Record<string, FakeEl> = { ".lb-sw": fakeEl(), ".lb-body": fakeEl() };
  el.querySelector = (sel) => nodes[sel] ?? null;
  const k = fakeCtx({}, { view: "library", start: ["kind=docs"] });
  k.ctx.data = createLiveProvider(client, maps, clock);
  k.ctx.now = () => clock.now();
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  assert.match(words(nodes[".lb-body"]!.innerHTML), /Offer letter/);
  assert.doesNotMatch(words(nodes[".lb-body"]!.innerHTML), /Fill from a record/);
});
