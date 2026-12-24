// The desktop was told something that got lost, or heard it too late: it waits for a person who does not have the controls. The next step of the agent clears that up by itself. H1, H2 and C1 are guard attacks.
import test from "node:test";
import assert from "node:assert/strict";
import { OMAR } from "../fixtures/harness.ts";
import { takeOver } from "../handlers/lifecycle.ts";
import { recordStart } from "../handlers/record.ts";
import { ToolError } from "../handlers/tools/common.ts";
import { tool, world } from "./tools.fixture.ts";

const gate = () => { let open!: () => void; const p = new Promise<void>((r) => (open = r)); return { p, open }; };
const said = (p: Promise<unknown>): Promise<string> => p.then((x) => `answered ${JSON.stringify(x)}`, (e: unknown) => `refused ${JSON.stringify(e)} ${e instanceof Error ? e.message : ""}`);

/** A desktop that refuses the tools while it believes a person has the controls, as the real one does (agentd main.ts). */
async function desk() {
  const w = await world();
  const holder = () => w.h.fake.computers.get(w.id)?.takeoverBy;
  const real = w.d.host.tool.bind(w.d.host);
  const ran: string[] = [];
  w.d.host.tool = async (a) => {
    if (holder() !== undefined && a.by !== "person") throw new ToolError("paused", "A person has the controls. The tools wait until they give them back.");
    ran.push(a.tool);
    return real(a);
  };
  const click = () => said(tool["computers.screen.click"]!(w.agent().ctx, { x: 5, y: 5 }));
  return { ...w, holder, click, ran: () => ran };
}

test("H1 the word that the desktop is free got lost: the agent works on, and its step runs once", async () => {
  const w = await desk(); const take = w.d.host.takeover.bind(w.d.host); const back = w.d.host.giveBack.bind(w.d.host); let n = 0;
  w.d.host.takeover = async (a) => { await take(a); throw new Error("timed out"); };
  w.d.host.giveBack = async (id) => { if (++n === 1) throw new Error("timed out"); return back(id); };
  assert.match(await said(takeOver(w.h.ctx, { computerId: w.id })), /did not hand over/);
  assert.notEqual(w.holder(), undefined, "the desktop still waits for dana");
  assert.match(await w.click(), /^answered/);
  assert.equal(w.holder(), undefined);
  assert.deepEqual(w.ran(), ["screen_app", "screen_click"], "the look at which app is open, then the click, each once");
});

test("H2 the takeover only landed after Vyre gave up on it: the agent works on", async () => {
  const w = await desk(); const take = w.d.host.takeover.bind(w.d.host); const g = gate(); let landed!: Promise<void>;
  w.d.host.takeover = async (a) => { landed = g.p.then(() => take(a)); throw new Error("timed out"); };
  await said(takeOver(w.h.ctx, { computerId: w.id }));
  g.open(); await landed;
  assert.notEqual(w.holder(), undefined);
  assert.match(await w.click(), /^answered/);
});

test("a person who has the controls keeps them, whatever the agent tries", async () => {
  const w = await desk();
  await takeOver(w.h.ctx, { computerId: w.id });
  const before = w.holder();
  assert.match(await w.click(), /^refused .*has the controls/);
  assert.equal(w.holder(), before);
  assert.deepEqual(w.ran(), []);
});

test("somebody takes the controls while the desktop is told it is free: they have them, and the step does not run", async () => {
  const w = await desk(); const g = gate(); const asked = gate(); const back = w.d.host.giveBack.bind(w.d.host); let n = 0;
  w.h.fake.computers.get(w.id)!.takeoverBy = OMAR;
  w.d.host.giveBack = async (id) => { if (++n === 1) { asked.open(); await g.p; } return back(id); };
  const step = w.click();
  await asked.p;
  await takeOver(w.h.ctx, { computerId: w.id });
  g.open();
  assert.match(await step, /^refused .*has the controls/);
  assert.deepEqual(w.ran(), []);
  assert.equal(w.holder(), w.h.rows("SELECT takeover_by FROM computers_computers")[0]!["takeover_by"], "the desktop knows who has them");
});

test("a desktop that says so again and again is asked twice, not for ever", async () => {
  const w = await desk(); const asked: string[] = [];
  w.d.host.tool = async (a) => { asked.push(a.tool); throw new ToolError("paused", "A person has the controls. The tools wait until they give them back."); };
  assert.match(await w.click(), /^refused .*has the controls/);
  assert.deepEqual(asked, ["screen_app", "screen_app", "screen_click", "screen_click"], "each question twice");
});

test("C1 two presses on record at once: one recording, and the second press hears that it runs", async () => {
  const w = await desk(); const starts: string[] = []; const record = w.d.host.record.bind(w.d.host); const g = gate();
  await takeOver(w.h.ctx, { computerId: w.id });
  w.d.host.record = async (a) => { if (a.action === "start") { starts.push(a.recordingId); await g.p; } return record(a); };
  const both = [1, 2].map(() => said(recordStart(w.h.ctx, { computerId: w.id })));
  await new Promise((r) => setImmediate(r));
  g.open();
  const got = (await Promise.all(both)).sort();
  assert.match(got[0]!, /^answered/);
  assert.match(got[1]!, /^refused .*already running/);
  assert.equal(starts.length, 1);
  assert.equal(w.h.rows("SELECT recording_id FROM computers_recordings").length, 1);
});

test("a recording that could not start does not stand in the way of the next press", async () => {
  const w = await desk(); const record = w.d.host.record.bind(w.d.host); let n = 0;
  await takeOver(w.h.ctx, { computerId: w.id });
  w.d.host.record = async (a) => { if (++n === 1) throw new Error("no room"); return record(a); };
  assert.match(await said(recordStart(w.h.ctx, { computerId: w.id })), /could not start recording/);
  assert.match(await said(recordStart(w.h.ctx, { computerId: w.id })), /^answered/);
});
