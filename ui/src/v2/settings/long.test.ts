// "Long tasks": where a turn stops and asks, for the Space and for each project (engine.checkpoint.get and set).
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";
import { makeSettingsLoad } from "./sample.ts";
import { makeSysLoad } from "./sys-sample.ts";

test("the AI accounts part says when long tasks stop to ask, by default after 200 steps, for the Space and each project", async () => {
  const el = fakeEl();
  const k = fakeCtx({ "settings.load": makeSettingsLoad(), "sys.load": makeSysLoad() }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  const w = words(el);
  assert.ok(w.includes("Long tasks stop and ask you after 200 steps"), w.slice(0, 300));
  assert.ok(w.includes("In Website they ask as the Space does"));
});

test("changing it tells the door, and 'never' turns it off", async () => {
  const el = fakeEl();
  const k = fakeCtx({ "settings.load": makeSettingsLoad() }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "after 200 steps");
  press(el, "never");
  assert.ok(k.acts.some((a) => a.a === "settings.set"));
  assert.deepEqual(k.acts.at(-1), { a: "settings.checkpoint-set", input: { scope: "space", off: true } });
});

