// Every surface mounts on a live Space that can answer nothing yet: every read null, every action refused, every stream unavailable. None may throw; each shows its empty state.
// A surface that fails is listed with the page error, one line per surface, so its lane can fix it.
import test from "node:test";
import assert from "node:assert/strict";
import { discover } from "./harness/build.ts";
import { closeBrowser, openSurface } from "./harness/browser.ts";

test.after(closeBrowser);

// Surfaces that still fail, found on 17 Dec 2026. They are reported, not failed, so the gate stays green while each lane fixes its own; a surface that now passes must be taken off this list
// (the test fails until it is), so the list can only shrink. A surface not on it that fails fails the gate.
const KNOWN_FAILING = new Set<string>([]);

test("every surface mounts with no maps and no throw", async () => {
  const failures: string[] = [];
  for (const s of discover()) {
    try {
      const o = await openSurface(s.name, { data: "nomaps", view: "" });
      // the surface's own first draw, then its watched reads (all null) and a turn of the clock
      await o.advance(1000);
      const errs = o.errors();
      const drew = (await o.text()).trim().length > 0 || (await o.count("*")) > 1;
      await o.close();
      if (errs.length) failures.push(`${s.name}: ${errs[0]}`);
      else if (!drew) failures.push(`${s.name}: drew nothing`);
    } catch (e) {
      failures.push(`${s.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const newOnes = failures.filter((f) => !KNOWN_FAILING.has(f.split(":")[0]!));
  assert.deepEqual(newOnes, [], "a surface that throws or draws nothing when the product has no answer yet");
  const failing = new Set(failures.map((f) => f.split(":")[0]!));
  const fixed = [...KNOWN_FAILING].filter((n) => !failing.has(n));
  assert.deepEqual(fixed, [], "these now pass with no maps: take them off KNOWN_FAILING");
  if (failures.length) console.log(`known failing with no maps:\n  ${failures.join("\n  ")}`);
});
