// The desktop did something and its answer came late or never. It may not go on waiting for a person who no longer has the controls: that keeps the agent out. C2, C4 and C5 are guard's attacks.
import test from "node:test";
import assert from "node:assert/strict";
import { asPerson, DANA, OMAR } from "../fixtures/harness.ts";
import { giveBack, remove, sleep, takeOver } from "../handlers/lifecycle.ts";
import { world } from "./tools.fixture.ts";

const gate = () => { let open!: () => void; const p = new Promise<void>((r) => (open = r)); return { p, open }; };
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const said = (p: Promise<unknown>): Promise<string> => p.then((x) => `answered ${JSON.stringify(x)}`, (e: unknown) => `refused ${e instanceof Error ? e.message : ""}`);

async function desk() {
  const w = await world();
  const omar = asPerson(w.h, { kind: "person", id: OMAR }); w.d.rebind();
  const row = () => w.h.rows("SELECT state, takeover_by FROM computers_computers")[0]!;
  const waitsFor = () => w.h.fake.computers.get(w.id)?.takeoverBy;
  return { ...w, omar, row, waitsFor };
}

test("C5 desktop: a take-over that fails after the desktop did it: the desktop is free for the agent again", async () => {
  const w = await desk(); const real = w.d.host.takeover.bind(w.d.host);
  w.d.host.takeover = async (a) => { await real(a); throw new Error("timed out"); };
  assert.match(await said(takeOver(w.h.ctx, { computerId: w.id })), /did not hand over/);
  assert.equal(w.row()["state"], "working");
  assert.equal(w.waitsFor(), undefined, "the agent is told it has the desktop, and the desktop waits for dana");
});

test("C5 desktop: a take-over that fails late, after somebody else took the controls, leaves them with that person", async () => {
  const w = await desk(); const g = gate(); let n = 0; const real = w.d.host.takeover.bind(w.d.host);
  w.d.host.takeover = async (a) => { if (++n === 1) { await g.p; await real(a); throw new Error("timed out"); } return real(a); };
  const first = said(takeOver(w.h.ctx, { computerId: w.id })); await tick();
  await giveBack(w.h.ctx, { computerId: w.id });
  await takeOver(w.omar.ctx, { computerId: w.id });
  g.open();
  assert.match(await first, /^refused/);
  assert.equal(w.row()["takeover_by"], OMAR);
  assert.equal(w.waitsFor(), OMAR, "the desktop was left with dana");
});

test("C2 desktop: dana gives back while the desktop is told once more that she has the controls: it ends with nobody", async () => {
  const w = await desk(); const late = gate(); const again = gate(); let backs = 0; let takes = 0;
  const back = w.d.host.giveBack.bind(w.d.host); const take = w.d.host.takeover.bind(w.d.host);
  w.d.host.giveBack = async (id) => { if (++backs === 2) await late.p; return back(id); };
  w.d.host.takeover = async (a) => { if (++takes === 3) await again.p; return take(a); };
  await takeOver(w.omar.ctx, { computerId: w.id });
  const [one, two] = [1, 2].map(() => said(giveBack(w.omar.ctx, { computerId: w.id }))); await one;
  await takeOver(w.h.ctx, { computerId: w.id });
  late.open(); await tick();
  assert.equal(takes, 3, "the desktop is being told that dana has them");
  await giveBack(w.h.ctx, { computerId: w.id });
  again.open(); await two;
  assert.equal(w.row()["state"], "working");
  assert.equal(w.waitsFor(), undefined, "the desktop still waits for dana, though she gave the controls back");
});

test("C4 desktop: two people take over a sleeping desktop at once: the second hears who has it, not that it is still starting", async () => {
  const w = await desk();
  await sleep(w.h.ctx, { computerId: w.id });
  const said2 = await Promise.all([said(takeOver(w.omar.ctx, { computerId: w.id })), said(takeOver(w.h.ctx, { computerId: w.id }))]);
  assert.equal(said2.filter((x) => x.startsWith("answered")).length, 1, said2.join(" | "));
  assert.match(said2.find((x) => x.startsWith("refused"))!, /Someone else has the controls/);
  assert.equal(w.waitsFor(), w.row()["takeover_by"]);
  assert.ok([DANA, OMAR].includes(String(w.waitsFor())));
});

test("C7 desktop: removing it waits until it has stopped, and stops it only once", async () => {
  const w = await desk(); const g = gate(); let stops = 0; const real = w.d.host.stop.bind(w.d.host);
  w.d.host.stop = async (a) => { stops++; await g.p; return real(a); };
  const asleep = said(sleep(w.h.ctx, { computerId: w.id })); await tick();
  const gone = said(remove(w.h.ctx, { computerId: w.id })); await tick();
  assert.deepEqual([stops, w.h.fake.removed.length], [1, 0], "it was removed while it was still stopping");
  g.open(); await asleep;
  assert.match(await gone, /^answered/);
  assert.deepEqual([stops, w.h.fake.removed.length], [1, 1]);
});
