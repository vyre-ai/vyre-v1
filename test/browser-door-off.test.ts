// The direct DevTools line stays off unless the Space asks for it: no ticket is made, even with a Space browser bound.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bindBrowserDoor, browserDoorTicket } from "../lib/browser-door-port.ts";

test("no DevTools ticket is made unless VYRE_BROWSER_DIRECT is 1", async () => {
  const before = process.env["VYRE_BROWSER_DIRECT"];
  let asked = 0;
  bindBrowserDoor(async () => {
    asked += 1;
    return { ticket: "t".repeat(32), address: "172.17.0.2", port: 9000 };
  });
  try {
    for (const v of [undefined, "", "0", "true"]) {
      if (v === undefined) delete process.env["VYRE_BROWSER_DIRECT"];
      else process.env["VYRE_BROWSER_DIRECT"] = v;
      assert.equal(await browserDoorTicket({ agentId: "a", wsBase: "ws://x/" }), null, `off for ${String(v)}`);
    }
    assert.equal(asked, 0, "the browser was never asked");
    process.env["VYRE_BROWSER_DIRECT"] = "1";
    assert.ok(await browserDoorTicket({ agentId: "a", wsBase: "ws://x/" }), "on when asked for");
  } finally {
    bindBrowserDoor(null);
    if (before === undefined) delete process.env["VYRE_BROWSER_DIRECT"];
    else process.env["VYRE_BROWSER_DIRECT"] = before;
  }
});
