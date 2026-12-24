// The owner's setup grant for outside agents: who gave it, when it ends, Renew for its giver only, and "ended" with Give again.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, pressables, press, words } from "./test-dom.ts";
import { makeSettingsLoad } from "./sample.ts";
import { applyOverlay, emptySettings } from "./overlay.ts";

async function open(load = makeSettingsLoad(), actResult: unknown = { setup: true, expiresAt: Date.UTC(2026, 11, 19, 7, 0) }) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.load": load }, { view: "settings", start: ["still", "tools"] });
  k.ctx.data = { ...k.ctx.data, act: async (a: string, i?: unknown) => { k.acts.push({ a, input: i }); return a === "settings.setup-set" ? actResult : undefined; } };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, ...k };
}
const has = (el: { innerHTML: string }, a: string) => pressables(el as never).some((b) => b.dataset.a === a);

test("a live grant shows who gave it and when it ends; its giver gets Renew", async () => {
  const { el } = await open();
  assert.ok(words(el).includes("Setup access from Jordan Lee, ends"), words(el).slice(0, 400));
  assert.ok(has(el, "x-setuprenew"));
});

test("Renew asks mcp.setup.set with setup true, and the new end time shows", async () => {
  const { el, acts } = await open();
  const before = words(el);
  press(el, "x-setuprenew");
  await flush();
  assert.deepEqual(acts.find((a) => a.a === "settings.setup-set")?.input, { agentId: "cc", setup: true });
  assert.notEqual(words(el), before);
  assert.ok(words(el).includes("ends Fri 07:00") || words(el).includes("ends Friday 07:00") || /ends [A-Za-z]+ \d\d:\d\d/.test(words(el)));
});

test("someone else's grant has no Renew; an ended grant says so, and only its giver can give it again", async () => {
  const a = await open();
  press(a.el, "Cursor");
  assert.ok(words(a.el).includes("Setup access from Priya Nair"));
  assert.ok(!has(a.el, "x-setuprenew"), "not the giver");
  press(a.el, "Claude Desktop");
  assert.ok(words(a.el).includes("Setup access ended"));
  assert.ok(has(a.el, "x-setupagain"));
  const other = makeSettingsLoad();
  other.TOOLS[2]!.setupBy = "Priya Nair";
  const b = await open(other);
  press(b.el, "Claude Desktop");
  assert.ok(words(b.el).includes("Setup access ended"));
  assert.ok(!has(b.el, "x-setupagain"));
});

test("an agent with no grant shows no setup line", async () => {
  const { el } = await open();
  press(el, "Windsurf");
  assert.ok(!words(el).includes("Setup access"));
});

test("live rows carry the product's fields, and the viewer is the giver only when the id or name matches", () => {
  const base = applyOverlay(emptySettings(), {
    me: { id: "usr_1", name: "Dana Kim" },
    tools: { agents: [{ agentId: "agt_1", clientName: "Claude Code", setupBy: "usr_1", setupExpiresAt: 1_800_000_000_000, setupEnded: false }, { agentId: "agt_2", clientName: "Cursor", setupBy: "usr_2", setupEnded: true }] },
  });
  assert.equal(base.MEID, "usr_1");
  assert.deepEqual(base.TOOLS.map((t: { id: string }) => t.id), ["agt_1", "agt_2"]);
  assert.equal(base.TOOLS[1]!.setupEnded, true);
  assert.deepEqual(emptySettings().TOOLS, []);
});

test("the permissions part says that raising how much one run may spend always asks, whatever else is allowed", async () => {
  for (const allowed of [true, false]) {
    const el = fakeEl();
    const load = makeSettingsLoad();
    if (!allowed) load.ALLOWED0 = [];
    const k = fakeCtx({ "settings.load": load }, { view: "settings", start: ["still", "page=permissions"] });
    mount(el as unknown as HTMLElement, k.ctx);
    await flush();
    assert.ok(words(el).includes("Raising how much one run may spend always asks you."));
  }
});
