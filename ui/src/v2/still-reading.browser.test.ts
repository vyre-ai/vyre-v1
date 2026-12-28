// While the index is still reading imported files, desktop search and phone Find say so, and the warning leaves by itself once reading catches up.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "./harness/browser.ts";
import { stillReading } from "./still-reading.ts";

after(closeBrowser);

test("the warning names one file or many", () => {
  assert.equal(stillReading(1), "Still reading 1 new file. Results may be missing.");
  assert.equal(stillReading(240), "Still reading 240 new files. Results may be missing.");
});

test("phone Find shows the warning and it goes away by itself on the next check", async () => {
  const s = await openSurface("phone", { view: "find", size: { width: 390, height: 844 } });
  try {
    await s.page.evaluate(`(() => {
      const p = window.__v2.provider;
      const real = p.get.bind(p);
      window.__reading = 2;
      window.__findCalls = 0;
      p.get = (name, input) => {
        if (name !== "phone.find") return real(name, input);
        window.__findCalls++;
        return Promise.resolve({ q: input.q, groups: [], reading: window.__reading });
      };
    })()`);
    await s.fill("input[data-in=find]", "zz");
    await s.waitFor(".fd [role=status]");
    assert.equal(await s.text(".fd [role=status]"), "Still reading 2 new files. Results may be missing.");
    await s.page.evaluate("window.__reading = 0; 0");
    const before = await s.page.evaluate<number>("window.__findCalls");
    await s.advance(1000);
    await s.page.waitForFunction(() => document.querySelector(".v2 .fd [role=status]") === null);
    const after = await s.page.evaluate<number>("window.__findCalls");
    assert.ok(after > before, "the surface asked again on its clock");
    assert.deepEqual(s.errors(), []);
  } finally { await s.close(); }
});

test("desktop search shows the warning and it goes away by itself on the next check", async () => {
  const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z" });
  try {
    await s.page.evaluate(`(() => {
      const p = window.__v2.provider;
      const real = p.get.bind(p);
      window.__reading = 2;
      window.__searchCalls = 0;
      p.get = (name, input) => {
        if (name !== "shell.search") return real(name, input);
        window.__searchCalls++;
        return Promise.resolve(Object.assign([], { reading: window.__reading }));
      };
    })()`);
    await s.click("[data-act=search]");
    await s.waitFor(".pal [role=status]");
    assert.equal(await s.text(".pal [role=status]"), "Still reading 2 new files. Results may be missing.");
    await s.page.evaluate("window.__reading = 0; 0");
    const before = await s.page.evaluate<number>("window.__searchCalls");
    await s.advance(1000);
    await s.page.waitForFunction(() => document.querySelector(".v2 .pal [role=status]") === null);
    const after = await s.page.evaluate<number>("window.__searchCalls");
    assert.ok(after > before, "the palette asked again on its clock");
    assert.deepEqual(s.errors(), []);
  } finally { await s.close(); }
});
