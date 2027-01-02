// What a person with the controls sends through the relay of an agent browser's live view: in order, after one question about the controls, and never from a watcher.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ask, open, sleep, world } from "../../tests/helpers/browser-stream-world.ts";

test("a watcher may give its panel's shape and nothing else of the page", async (t) => {
  const w = await world();
  t.after(w.close);
  const watch = await open(w.port, `/browsers/agt_dex/ws?ticket=${w.issue("watch", false)}`);
  watch.ws.send(JSON.stringify({ t: "shape", width: 700, height: 900, desk: true }));
  assert.equal((await ask(watch, { t: "screen", width: 390, height: 600 })).t, "refused");
  assert.deepEqual(w.upstreamInput.map((x) => (JSON.parse(x) as { t: string }).t), ["shape"]);
  watch.ws.close();
});

// 25 Dec 2026, a colleague far from the server: every letter asked the service by itself whether the person still has the controls, so typing came seconds late, and a quick answer overtook a slow one.
test("what a person types while the service is asked about the controls arrives whole and in order, after one question", async (t) => {
  const w = await world();
  t.after(w.close);
  let asked = 0;
  // the first answer takes longer than a later one, which must not overtake it
  w.setHolds(async () => {
    if (++asked === 1) await sleep(150);
    return true;
  });
  const v = await open(w.port, `/browsers/agt_dex/ws?ticket=${w.issue("take", true)}`);
  const word = [..."hello there"];
  const acks = await Promise.all(word.map((text) => ask(v, { t: "type", text })));
  assert.deepEqual(acks.map((a) => a.t), word.map(() => "ack"));
  assert.equal(w.upstreamInput.map((x) => (JSON.parse(x) as { text: string }).text).join(""), "hello there");
  assert.equal(asked, 1, "one question for all of them");
  v.ws.close();
});

test("an answer that never comes is a no, and the letters after it do not wait for ever", async (t) => {
  const w = await world();
  t.after(w.close);
  w.setHolds(() => new Promise<boolean>(() => {}));
  const v = await open(w.port, `/browsers/agt_dex/ws?ticket=${w.issue("take", true)}`);
  assert.equal((await ask(v, { t: "type", text: "a" })).t, "refused");
  assert.deepEqual(w.upstreamInput, []);
  v.ws.close();
});

test("going to an address is input like a press: with the controls it goes through, for a watcher it does not, and who lost the controls is told so", async (t) => {
  const w = await world();
  t.after(w.close);
  const go = { t: "go", to: "url", url: "https://a.example/" };
  const watch = await open(w.port, `/browsers/agt_dex/ws?ticket=${w.issue("watch", false)}`);
  const no = (await ask(watch, go)) as { t: string; lost?: boolean };
  assert.deepEqual([no.t, no.lost], ["refused", undefined], "a watcher had nothing to lose");
  assert.deepEqual(w.upstreamInput, []);
  const take = await open(w.port, `/browsers/agt_dex/ws?ticket=${w.issue("take", true)}`);
  assert.equal((await ask(take, go)).t, "ack");
  assert.equal((JSON.parse(w.upstreamInput[0]!) as { url: string }).url, go.url);
  w.setHolds(false);
  await sleep(600);
  const lost = (await ask(take, go)) as { t: string; lost?: boolean };
  assert.deepEqual([lost.t, lost.lost], ["refused", true]);
  assert.equal(w.upstreamInput.length, 1);
  watch.ws.close();
  take.ws.close();
});

test("opening, using or closing a tab is input like a press: with the controls it goes through, for a watcher it does not", async (t) => {
  const w = await world();
  t.after(w.close);
  const tab = { t: "tab", do: "close", id: "T1" };
  const watch = await open(w.port, `/browsers/agt_dex/ws?ticket=${w.issue("watch", false)}`);
  assert.equal((await ask(watch, tab)).t, "refused");
  assert.deepEqual(w.upstreamInput, []);
  const take = await open(w.port, `/browsers/agt_dex/ws?ticket=${w.issue("take", true)}`);
  assert.equal((await ask(take, tab)).t, "ack");
  const { do: what, id } = JSON.parse(w.upstreamInput[0]!) as { do: string; id: string };
  assert.deepEqual([what, id], ["close", "T1"]);
  watch.ws.close();
  take.ws.close();
});

// 25 Dec 2026, a colleague far from the server: after taking over, the first press waited for a new pass and a new line, almost two seconds. The pass goes down the open line now, with the press right behind it.
test("a watcher's open line takes input once it shows the pass of a take-over, and the press sent right behind the pass goes through", async (t) => {
  const w = await world();
  t.after(w.close);
  const v = await open(w.port, `/browsers/agt_dex/ws?ticket=${w.issue("watch", false)}`);
  assert.equal((await ask(v, { t: "type", text: "early" })).t, "refused");
  const pass = w.issue("take", true);
  const [shown, press] = await Promise.all([ask(v, { t: "control", ticket: pass }), ask(v, { t: "type", text: "a" })]);
  assert.deepEqual([shown.t, press.t], ["ack", "ack"]);
  assert.deepEqual(w.upstreamInput.map((x) => (JSON.parse(x) as { t: string; text?: string }).text), ["a"], "the browser service never sees the pass");
  // whoever gives the controls back is stopped on this line like on any other
  w.setHolds(false);
  await sleep(600);
  const lost = (await ask(v, { t: "type", text: "b" })) as { t: string; lost?: boolean };
  assert.deepEqual([lost.t, lost.lost], ["refused", true]);
  assert.equal(w.upstreamInput.length, 1);
  v.ws.close();
});

const bad: [string, (w: Awaited<ReturnType<typeof world>>) => unknown][] = [
  ["a pass that only watches", (w) => w.issue("p", false)],
  ["somebody else's pass", (w) => w.issue("p", true, "usr_omar")],
  ["a pass nobody gave out", () => "cpt_made_up"],
  ["no pass", () => undefined],
  ["a pass of somebody who gave the controls back since", (w) => (w.setHolds(false), w.issue("p", true))],
  ["a question about the controls that is never answered", (w) => (w.setHolds(() => new Promise<boolean>(() => {})), w.issue("p", true))],
];
for (const [what, make] of bad)
  test(`a watcher's line stays a watcher's line with ${what}`, async (t) => {
    const w = await world();
    t.after(w.close);
    const v = await open(w.port, `/browsers/agt_dex/ws?ticket=${w.issue("watch", false)}`);
    const ticket = make(w);
    const [shown, press] = await Promise.all([ask(v, { t: "control", ticket }), ask(v, { t: "type", text: "a" })]);
    assert.deepEqual([shown.t, press.t], ["refused", "refused"]);
    w.setHolds(true); // also later, when that person does hold the controls: this line never showed a good pass
    await sleep(600);
    assert.equal((await ask(v, { t: "type", text: "b" })).t, "refused");
    assert.deepEqual(w.upstreamInput, []);
    v.ws.close();
  });
