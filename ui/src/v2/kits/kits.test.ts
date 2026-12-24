// The Ready-made window: what a person sees and presses, over a stand-in that answers as the kits module does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeCtx, fakeEl, press, words } from "../settings/test-dom.ts";
import { sampleContents, sampleKits } from "./sample.ts";
import { mount, ordered } from "./kits.ts";

const tick = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

function open(over: { id?: string; fail?: unknown; company?: string } = {}) {
  const kits = sampleKits().kits;
  const acts: unknown[] = [];
  const opens: unknown[] = [];
  const { ctx } = fakeCtx({}, {
    ...(over.id ? { id: over.id } : {}),
    data: {
      get: async (q: string) => (q === "kits.list" ? { kits: structuredClone(kits) } : q === "kits.contents" ? sampleContents() : { name: over.company ?? "Harbour Law" }),
      watch: () => () => {},
      act: async (a: string, i: unknown) => { acts.push([a, i]); if (over.fail) throw over.fail; },
      stream: () => ({ send() {}, close() {} }),
    },
    onOpen: (o) => void opens.push(o),
  });
  const el = fakeEl();
  mount(el as unknown as HTMLElement, ctx);
  return { el, acts, opens };
}

test("only Kits with words of their own are offered, and the one that fits the company comes first", async () => {
  const { el } = open();
  await tick();
  const seen = words(el);
  assert.ok(seen.indexOf("Law firm intake") < seen.indexOf("Design studio"));
  assert.doesNotMatch(seen, /kit_base/);
  const rows = sampleKits().kits.flatMap((k) => (k.offer ? [{ ...k, offer: k.offer }] : []));
  assert.equal(ordered(rows, "Bright Design Co")[0]!.offer.title, "Design studio");
  assert.equal(ordered(rows, "Lawson and sons")[0]!.offer.title, "Design studio", "a word inside another word does not count");
});

test("a row says what comes with it before anything is added, then Add adds it and offers the first thing to do", async () => {
  const { el, acts, opens } = open();
  await tick();
  press(el, "open");
  await tick();
  const seen = words(el);
  for (const w of ["Intake clerk", "Contact us", "Client intake", "Lead"]) assert.match(seen, new RegExp(w));
  assert.doesNotMatch(seen, /Lead page/);
  assert.equal(acts.length, 0);
  press(el, "add");
  await tick();
  assert.deepEqual(acts, [["kits.add", { kitId: "kit_intake" }]]);
  assert.match(words(el), /Added/);
  press(el, "first");
  assert.deepEqual(opens, [{ kind: "data", id: "lead" }]);
});

test("somebody who may not add it is told who can, and nothing shows as added", async () => {
  const { el } = open({ fail: Object.assign(new Error("no"), { code: "permission.denied" }) });
  await tick();
  press(el, "open");
  await tick();
  press(el, "add");
  await tick();
  assert.match(words(el), /owner or admin/);
  assert.doesNotMatch(words(el), /Added/);
});

test("Skip is there when setup lands here, and nowhere else", async () => {
  const setup = open({ id: "first" });
  await tick();
  press(setup.el, "skip");
  assert.deepEqual(setup.opens, [{ kind: "home" }]);
  const later = open();
  await tick();
  assert.doesNotMatch(words(later.el), /Skip/);
});

test("a Kit's own words are only ever text, never part of the page", async () => {
  const bad = '<img src=x onerror=alert(1)>';
  const { ctx } = fakeCtx({}, {
    data: {
      get: async (q: string) => (q === "kits.list" ? { kits: [{ kitId: bad, installed: false, offer: { title: bad, summary: bad, words: [], first: bad, type: "lead" } }] } : q === "kits.contents" ? { changes: [{ kind: "role", title: bad }] } : {}),
      watch: () => () => {},
      act: async () => {},
      stream: () => ({ send() {}, close() {} }),
    },
  });
  const el = fakeEl();
  mount(el as unknown as HTMLElement, ctx);
  await tick();
  press(el, "open");
  await tick();
  assert.doesNotMatch(el.innerHTML, /<img/);
});

test("opening a Kit with the keyboard keeps the place on that Kit, though the list is drawn anew", async () => {
  const { el } = open();
  await tick();
  const focused: string[] = [];
  el.querySelectorAll = () => ["kit_studio", "kit_intake"].map((id) => ({ dataset: { a: "open", id }, disabled: false, focus: () => void focused.push(id) }));
  const g = globalThis as { document?: unknown };
  g.document = { activeElement: { dataset: { a: "open", id: "kit_intake" } } };
  try {
    press(el, "open");
    await tick();
  } finally {
    delete g.document;
  }
  assert.ok(focused.length > 0);
  assert.deepEqual([...new Set(focused)], ["kit_intake"]);
});

test("a refusal that already says to press Add is said once, and does not also say nothing was added", async () => {
  const said = 'Could not install "Client intake". What was already added stays. Press Add again to finish.';
  const { el } = open({ fail: Object.assign(new Error("no"), { sentence: said }) });
  await tick();
  press(el, "open");
  await tick();
  press(el, "add");
  await tick();
  assert.equal(words(el).match(/Press Add/g)?.length, 1);
  assert.doesNotMatch(words(el), /It was not added/);
});

test("while a Kit is being added its button can still hold the keyboard, and a second press adds nothing", async () => {
  const acts: string[] = [];
  const { ctx } = fakeCtx({}, {
    data: {
      get: async (q: string) => (q === "kits.list" ? sampleKits() : q === "kits.contents" ? sampleContents() : {}),
      watch: () => () => {},
      act: (a: string) => { acts.push(a); return new Promise<never>(() => {}); },
      stream: () => ({ send() {}, close() {} }),
    },
  });
  const el = fakeEl();
  mount(el as unknown as HTMLElement, ctx);
  await tick();
  press(el, "open");
  await tick();
  press(el, "add");
  await tick();
  const button = el.innerHTML.match(/<button[^>]*data-a="add"[^>]*>/)?.[0] ?? "";
  assert.match(button, /aria-disabled="true"/);
  assert.doesNotMatch(button, / disabled/);
  press(el, "add");
  await tick();
  assert.equal(acts.length, 1);
});
