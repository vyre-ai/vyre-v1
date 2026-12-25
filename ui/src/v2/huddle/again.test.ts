// A huddle that is over stays over: a reload does not start one, and a page that was taken out stops listening.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "./model.ts";
import { sampleData } from "./sample.ts";
import { text } from "./testkit.ts";

const room = (state: "in" | "left"): unknown => ({ huddleId: "h1", threadId: "t1", state: "live", parties: [{ who: "u1", kind: "person", muted: false, speaking: false, state }] });

async function page(now: () => unknown) {
  const data = sampleData();
  const asked: string[] = [];
  let left = 0;
  const get = data.get;
  data.get = (async (q: string, i?: unknown) => (q === "session.me" ? { id: "u1" } : get(q as never, i as never))) as typeof data.get;
  data.act = (async (a: string) => { asked.push(a); if (a === "huddle.now") return { huddle: now() }; if (a === "huddle.join") return { huddle: room("in") }; return { ok: true }; }) as typeof data.act;
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: () => undefined, onLeave: () => { left++; } }, { view: "huddle", id: "t1" });
  await m.ready;
  return { m, asked, left: () => left };
}

test("a window that comes back after the huddle ended says so and starts no new one", async () => {
  const p = await page(() => null);
  assert.equal(await p.m.joinLive(true), null);
  assert.deepEqual(p.asked, ["huddle.now"]);
  assert.match(text(p.m.html()), /Huddle ended\./);
});

test("a window that comes back while my seat still says in goes back into the huddle", async () => {
  const p = await page(() => room("in"));
  assert.ok(await p.m.joinLive(true));
  assert.deepEqual(p.asked.slice(0, 2), ["huddle.now", "huddle.join"]);
});

test("a window that comes back after I left, with others still in, waits for a press on Join", async () => {
  const p = await page(() => room("left"));
  assert.equal(await p.m.joinLive(true), null);
  assert.deepEqual(p.asked, ["huddle.now"]);
  assert.match(text(p.m.html()), /You left the huddle\..*Join/);
});

test("pressing Huddle starts one when none is running", async () => {
  const p = await page(() => null);
  assert.ok(await p.m.joinLive());
  assert.deepEqual(p.asked.slice(0, 2), ["huddle.voice", "huddle.join"]);
});

test("a page whose seat was taken away ends the call and stops listening", async () => {
  let h: unknown = room("in");
  const p = await page(() => h);
  await p.m.joinLive();
  assert.equal(await p.m.stillIn(), true);
  assert.equal(p.left(), 0);
  h = null;
  assert.equal(await p.m.stillIn(), false);
  assert.equal(p.left(), 1);
  assert.match(text(p.m.html()), /Huddle ended\./);
});

test("a server that cannot be asked does not end the call", async () => {
  const p = await page(() => { throw new Error("offline"); });
  await p.m.joinLive();
  await assert.rejects(p.m.stillIn());
  assert.equal(p.left(), 0);
});
