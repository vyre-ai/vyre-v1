// Your own message on the phone has four equal corners, as on the computer.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeOwn, withHome } from "./tests/phone-kit.ts";

after(closeOwn);

test("your own bubble has four equal corners", async () => {
  const p = await withHome(() => {}, {}, "thread", "calls:followup");
  const corners = await p.locator(".ms.me .ms-t").first().evaluate((e) => { const s = getComputedStyle(e); return [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius]; });
  assert.deepEqual(corners, ["20px", "20px", "20px", "20px"]);
  await p.close();
});
