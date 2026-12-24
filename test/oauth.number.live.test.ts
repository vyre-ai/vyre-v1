// Connecting an app by typing its number, on a booted daemon: wrong numbers are counted even though each one is refused.
import assert from "node:assert/strict";
import { Client, withOutsideSpace as withSpace } from "./support/outside-client.ts";

withSpace("five wrong numbers hold the person, and then even the right one is refused", async (s, owner, mcp) => {
  const c = new Client(mcp);
  await c.discover();
  await c.register();
  const { number, requestId, proof } = await c.authorize();
  const wrong = String((Number(number) + 1) % 1_000_000).padStart(6, "0");
  for (let i = 0; i < 5; i++) assert.equal((await s.call("mcp.oauth.allow", owner, { code: wrong })).body?.error?.code, "validation.not_found", `try ${i + 1}`);
  assert.equal((await s.call("mcp.oauth.allow", owner, { code: number })).body?.error?.code, "permission.limit");
  assert.equal((await s.call("mcp.oauth.request", owner, { code: number })).body?.error?.code, "permission.limit");
  assert.equal((await c.wait(requestId, proof)).status, "waiting", "nothing was allowed");
});
