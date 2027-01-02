// An agent that waits for you is said under its reply on the phone too, unless a question card already asks.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeOwn, withHome } from "./tests/phone-kit.ts";

after(closeOwn);

const work = (waitsFor: string) => ({ "room.work": { at: 1, done: false, rows: [{ id: "mira", kind: "agent", agentId: "mira", state: "needs_you", waitsFor: { kind: waitsFor } }] } });

test("a chat whose agent waits for an answer says so under the reply", async () => {
  const p = await withHome(() => undefined, work("answer"), "thread", "calls:list");
  await p.waitForSelector(".thr .chat .ph-waits");
  assert.match(await p.locator(".ph-waits").innerText(), /Mira is waiting for your answer/);
  if (process.env["SHOT"]) await p.screenshot({ path: process.env["SHOT"] });
});

test("a question card on screen says it itself, and the line goes when the wait is over", async () => {
  const p = await withHome(() => undefined, work("answer"), "thread", "calls:list");
  await p.waitForSelector(".ph-waits");
  const hear = (v: unknown) => p.evaluate((w) => (window as unknown as { __on: Record<string, (x: unknown) => void> }).__on["room.work"]!(w), v);
  await p.evaluate(() => document.querySelector(".thr .chat")!.insertAdjacentHTML("beforeend", "<div data-askcard=x></div>"));
  await hear({ ...work("approval")["room.work"], at: 2 });
  assert.equal(await p.locator(".ph-waits").count(), 0);
  await p.evaluate(() => document.querySelector("[data-askcard=x]")!.remove());
  await hear({ ...work("answer")["room.work"], at: 3 });
  assert.equal(await p.locator(".ph-waits").count(), 1);
  await hear({ at: 4, done: true, rows: [] });
  assert.equal(await p.locator(".ph-waits").count(), 0);
});
