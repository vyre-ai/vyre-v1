// The page's own sends while an agent acts, in the person's own Chrome (design: team/v1/DESIGN-agent-request-hold.md), against a real Chromium over its own debugger and a server that records every request it
// receives. A press the page turns into a POST in script (a listener at the root, which no look at the control can see) is paused at the browser, held as ONE card per act, and goes out once, as the page
// built it, only on a yes.
import test from "node:test";
import assert from "node:assert/strict";
import { fieldListens } from "../../../apps/chrome/src/agent/listens.js";
import { kit } from "./support/browser-kit.ts";
import type { Kit } from "./support/browser-kit.ts";
import { CALL, ROOT, rig as rigIn, sleep } from "./support/hold-rig.ts";

let k: Kit;
test.before(async () => {
  k = await kit();
});
test.after(async () => {
  await k.close();
});

const rig = (html: string, over: { lifeMs?: number } = {}) => rigIn(k, html, over);
const received = () => k.seen.map((s) => `${s.method} ${s.url}`);


test("R: a send the page makes in script after the agent's press is held at the browser, and goes out once, as built, on a yes", async () => {
  const r = await rig(ROOT);
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  assert.deepEqual(received(), [], "nothing left the browser");
  assert.equal(r.holds.length, 1);
  assert.match(r.holds[0]!.summary, /^Mira's press on 127\.0\.0\.1:\d+ is about to send 1 request$/);
  assert.match(r.holds[0]!.card!.requests, /^POST 127\.0\.0\.1:\d+\/cart$/, "method, host and path only: never the body");
  const out = await r.hold.release(r.holds[0]!.id);
  assert.deepEqual(out, { released: 1, gone: 0 });
  assert.equal(await r.page.evaluate("window.__done"), "sent");
  assert.deepEqual(received(), ["POST /cart"]);
  assert.equal(k.seen[0]!.body, "card=1", "the page's own request, unchanged");
  assert.deepEqual(await r.hold.release(r.holds[0]!.id), { released: 0, gone: 0 }, "a second yes sends nothing");
  await r.page.close();
});

test("R: a no fails the page's fetch and nothing leaves", async () => {
  const r = await rig(ROOT);
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  assert.equal(r.holds.length, 1);
  assert.ok(r.holds[0]!.onDrop);
  r.holds[0]!.onDrop!();
  assert.equal(await r.page.evaluate("window.__done"), "failed");
  assert.deepEqual(received(), []);
  await r.page.close();
});

test("R: every send in one act is ONE card, approved together; another host is listed in it, never a second card", async () => {
  const r = await rig(`<div id="b" style="padding:20px">Go</div><script>
  document.getElementById("b").addEventListener("click", () => { window.__all = Promise.allSettled([
    fetch("/one", { method: "POST", body: "a" }), fetch("/two", { method: "PUT", body: "b" }), fetch("/three", { method: "DELETE" }),
    fetch(location.origin.replace("127.0.0.1", "localhost") + "/other", { method: "POST", body: "c", mode: "no-cors" }) ]); });
  </script>`);
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(500);
  assert.equal(r.holds.length, 1, "one card");
  assert.match(r.holds[0]!.summary, /is about to send 4 requests$/);
  assert.equal(r.holds[0]!.kind, "delete", "the worst of them names the card");
  const lines = r.holds[0]!.card!.requests.split("\n");
  assert.equal(lines.length, 4);
  assert.ok(lines.some((l) => /^POST localhost:\d+\/other \(another site\)$/.test(l)));
  assert.deepEqual(received(), []);
  const out = await r.hold.release(r.holds[0]!.id);
  assert.equal(out.released, 4);
  await r.page.evaluate("window.__all");
  assert.deepEqual(received().sort(), ["DELETE /three", "POST /one", "POST /other", "PUT /two"]);
  await r.page.close();
});

test("R: a GET, a HEAD and an OPTIONS pass at once with no card; a page that loads while an act runs is not slowed", async () => {
  const r = await rig(`<div id="b" style="padding:20px">Go</div><script>
  document.getElementById("b").addEventListener("click", async () => { await fetch("/read"); await fetch("/head", { method: "HEAD" }); await fetch("/opt", { method: "OPTIONS" }); window.__ok = true; });
  </script>`);
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  await r.page.waitForFunction("window.__ok === true");
  r.hold.end(1);
  assert.deepEqual(received(), ["GET /read", "HEAD /head", "OPTIONS /opt"]);
  assert.equal(r.holds.length, 0);
  await r.page.close();
});


test("R: a send that follows the person's own touch passes", async () => {
  const r = await rig(ROOT);
  await r.hold.begin(1, CALL);
  r.hold.personTouched(1);
  await r.page.click("#b");
  assert.equal(await r.page.evaluate("window.__done"), "sent");
  assert.equal(r.holds.length, 0);
  r.hold.end(1);
  await r.page.close();
});

test("R: a call already approved (a held one released by a yes) runs its own requests without a second card", async () => {
  const r = await rig(ROOT);
  await r.hold.begin(1, CALL);
  await r.hold.allow(1, async () => {
    await r.page.click("#b");
    assert.equal(await r.page.evaluate("window.__done"), "sent");
  });
  assert.equal(r.holds.length, 0);
  r.hold.end(1);
  await r.page.close();
});

test("R: an upload goes out exactly as the page built it once approved", async () => {
  const r = await rig(`<div id="b" style="padding:20px">Upload</div><script>
  document.getElementById("b").addEventListener("click", () => { const f = new FormData(); f.append("file", new Blob(["a long enough file body ".repeat(2000)], { type: "text/plain" }), "deed.txt"); window.__done = fetch("/up", { method: "POST", body: f }).then(() => "sent", () => "failed"); });
  </script>`);
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  assert.deepEqual(received(), []);
  assert.ok(!r.holds[0]!.card!.requests.includes("deed.txt"), "a file name is not on the card");
  await r.hold.release(r.holds[0]!.id);
  assert.equal(await r.page.evaluate("window.__done"), "sent");
  assert.ok(k.seen[0]!.body.includes("a long enough file body") && k.seen[0]!.body.includes('filename="deed.txt"'));
  await r.page.close();
});

test("R: a hold that is never answered fails its requests when its life runs out, and nothing waits for ever", async () => {
  const r = await rig(ROOT, { lifeMs: 5_000 });
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  r.clock.t += 6_000;
  r.hold.sweep();
  assert.equal(await r.page.evaluate("window.__done"), "failed");
  assert.deepEqual(received(), []);
  assert.deepEqual(await r.hold.release(r.holds[0]!.id), { released: 0, gone: 0 });
  await r.page.close();
});

test("R: if the debugger lets go, the card for what it paused is withdrawn", async () => {
  const r = await rig(ROOT);
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  assert.equal(r.holds.length, 1);
  for (const h of r.detachers) h(1);
  assert.equal(r.holds[0]!.dropped, true);
  await r.page.close();
});

test("R: if the pause cannot be put on, the act is refused and not done", async () => {
  const r = await rig(ROOT);
  await r.page.close();
  await assert.rejects(() => r.hold.begin(1, CALL), /could not|cannot be watched|error/);
});

test("R: the scheduler is asked to tick while a card is open, once, and to stop when none is: after a yes, after a no and after expiry", async () => {
  const r = await rig(ROOT, { lifeMs: 5_000 });
  assert.deepEqual(r.ticks, []);
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  assert.deepEqual(r.ticks, ["on"], "on when the first card opens");
  await r.hold.release(r.holds[0]!.id);
  assert.deepEqual(r.ticks, ["on", "off"], "off after a yes");
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  await sleep(300);
  assert.deepEqual(r.ticks, ["on", "off", "on"]);
  r.clock.t += 6_000;
  r.hold.sweep();
  await sleep(200);
  assert.deepEqual(r.ticks, ["on", "off", "on", "off"], "off after the hold runs out");
  r.hold.end(1);
  await r.page.close();
});

test("R: a framework's root listener does not hold a plain checkbox, and the POST that press causes is held by the hold on the page's own sends", async () => {
  const r = await rig(`<div id="root"><label><input id="b" type="checkbox"> Remember me</label></div><script>
  document.getElementById("root").addEventListener("change", () => { window.__done = fetch("/prefs", { method: "POST", body: "remember=1" }).then(() => "sent", () => "failed"); });
  </script>`);
  const session = await k.cdp(r.page);
  const at = (await r.page.evaluate(`(() => { const b = document.getElementById("b").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`)) as { x: number; y: number };
  assert.equal(await fieldListens((m: string, a?: object) => session.send(m as never, a as never), at), false, "the walk does not read the framework's root as this control's own listener");
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  assert.deepEqual(received(), [], "the checkbox was pressed and the send it caused did not leave");
  assert.equal(r.holds.length, 1);
  assert.match(r.holds[0]!.card!.requests, /^POST 127\.0\.0\.1:\d+\/prefs$/);
  await r.hold.release(r.holds[0]!.id);
  assert.equal(await r.page.evaluate("window.__done"), "sent");
  assert.deepEqual(received(), ["POST /prefs"]);
  await r.page.close();
});
