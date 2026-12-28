// After an outage with an unchanged chat, does a watch tell the screen that the server answered again?
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "./index.ts";
import { clock, fakeClient, tick } from "./fake-client.ts";

test("a chat that did not change still says the server is back after a lost read", async () => {
  const c = fakeClient();
  c.answers["chats.list"] = [{ id: 1 }];
  const call = c.call.bind(c);
  let down = false;
  let lost = 0;
  c.call = (async (...a: Parameters<typeof call>) => {
    if (down) { lost++; throw new TypeError("Failed to fetch"); }
    return call(...a);
  }) as typeof c.call;
  const p = createLiveProvider(c, { get: { "phone.thread": { cap: "chats.list" } } }, clock());
  let answers = 0;
  const off = p.watch("phone.thread", {}, () => { answers++; });
  await tick();
  assert.equal(answers, 1);
  down = true;
  c.fire();
  await tick();
  assert.equal(lost, 1, "the read was lost");
  down = false;
  c.fire();
  await tick();
  off();
  assert.equal(answers, 2, "the screen hears nothing when the server is back");
});
