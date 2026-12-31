// A server in a container has no vyre-server: the updates handlers leave a wish in the data folder and read the answer the server machine writes (host/src/seams/updates-wish.ts).
// Real files in a temporary data folder, the real host seam, the real handlers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createUpdatesHost } from "../../../host/src/seams/updates.ts";
import { configureUpdates, handlers } from "../impl.ts";
import { NOW, world } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";

const status = handlers["updates.status"];
const channelSet = handlers["updates.channel_set"];
const check = handlers["updates.check"];
const apply = handlers["updates.apply"];
const rollback = handlers["updates.rollback"];

const SECONDS = Math.floor(NOW / 1000);

interface Answer {
  state?: string;
  channel?: string;
  version?: string;
  chosen?: number;
  press?: number;
  at?: number;
}
const line = (a: Answer = {}): string =>
  `state=${a.state ?? "idle"} channel=${a.channel ?? "stable"} version=${a.version ?? "1.2.0"} chosen=${a.chosen ?? 0} press=${a.press ?? 0} at=${a.at ?? SECONDS}\n`;

interface Box {
  w: World;
  dir: string;
  answer(a?: Answer): void;
  raw(text: string): void;
  wish(): string | null;
}

/** A world whose installer is not there (no vyre-server), in a fresh data folder. */
async function box(t: { after(fn: () => void): void }): Promise<Box> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-wish-"));
  const w = await world();
  const host = createUpdatesHost({
    dataDir: dir,
    version: "1.2.0",
    run: async () => ({ code: 127, stdout: "", stderr: "" }),
  });
  assert.ok(host.machine, "a data folder gives the host its way to the machine");
  configureUpdates({ ...w.drivers, installer: host.installer, machine: host.machine });
  t.after(() => {
    configureUpdates(null);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const file = path.join(dir, "updates-wish");
  return {
    w,
    dir,
    answer: (a) => fs.writeFileSync(path.join(dir, "updates-answer"), line(a)),
    raw: (text) => fs.writeFileSync(path.join(dir, "updates-answer"), text),
    wish: () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null),
  };
}

const channelNow = async (b: Box): Promise<string> => ((await status(b.w.ctx, {})) as { channel: string }).channel;
const serverNow = async (b: Box): Promise<string | undefined> =>
  ((await status(b.w.ctx, {})) as { server?: string }).server;

test("machine: while the machine listens, status shows this server version, the stored channel and the machine state", async (t) => {
  const b = await box(t);
  b.answer({ state: "went-back" });
  assert.deepEqual(await status(b.w.ctx, {}), { current: "1.2.0", channel: "stable", server: "went-back" });
});

test("machine: an answer that is old, malformed, too long or missing is no answer, and status is as before", async (t) => {
  const b = await box(t);
  const before = { current: "1.2.0", managedElsewhere: true, channel: "stable" };
  assert.deepEqual(await status(b.w.ctx, {}), before, "no file");
  const bad = [
    line({ at: SECONDS - 300 }),
    line({ state: "updating", at: SECONDS - 1800 }),
    line({ state: "sleeping" }),
    line({ channel: "edge" }),
    line({ version: "new" }),
    line().replace("chosen=0 ", ""),
    line().trimEnd(),
    ` ${line()}`,
    `${line()}${line()}`,
    line().replace("\n", " extra=1\n"),
    line({ version: `1.2.0-${"a".repeat(300)}` }),
    "",
  ];
  for (const text of bad) {
    b.raw(text);
    assert.deepEqual(await status(b.w.ctx, {}), before, JSON.stringify(text));
  }
});

test("machine: an answer counts for 5 minutes, or 30 while it is updating", async (t) => {
  const b = await box(t);
  b.answer({ at: SECONDS - 299 });
  assert.equal(await serverNow(b), "idle");
  b.answer({ state: "updating", at: SECONDS - 1799 });
  assert.equal(await serverNow(b), "updating");
});

test("machine: switched off on the server is said, and nothing else changes", async (t) => {
  const b = await box(t);
  b.answer({ state: "off" });
  assert.deepEqual(await status(b.w.ctx, {}), {
    current: "1.2.0",
    managedElsewhere: true,
    channel: "stable",
    server: "off",
  });
  await b.w.publish({ version: "1.3.0" });
  await assert.rejects(async () => apply(b.w.ctx, {}), /not installed/);
  assert.equal(b.wish(), null);
});

test("machine: choosing stable or beta writes the wish with a new choice number and keeps the press; nightly writes none", async (t) => {
  const b = await box(t);
  await channelSet(b.w.ctx, { channel: "beta" });
  assert.equal(b.wish(), "channel=beta chosen=1 press=0\n");
  fs.writeFileSync(path.join(b.dir, "updates-wish"), "channel=beta chosen=4 press=77\n");
  await channelSet(b.w.ctx, { channel: "stable" });
  assert.equal(b.wish(), "channel=stable chosen=5 press=77\n");
  await channelSet(b.w.ctx, { channel: "nightly" });
  assert.equal(b.wish(), "channel=stable chosen=5 press=77\n");
  assert.deepEqual(fs.readdirSync(b.dir), ["updates-wish"], "no temporary file is left");
});

test("machine: after an old backup is put back, the numbers go on from what the machine wrote", async (t) => {
  const b = await box(t);
  b.answer({ chosen: 40, press: 90 });
  await channelSet(b.w.ctx, { channel: "beta" });
  assert.equal(b.wish(), "channel=beta chosen=41 press=90\n");
  await b.w.publish({ version: "1.3.0", channel: "beta" });
  b.answer({ chosen: 41, press: 90, channel: "beta" });
  await apply(b.w.ctx, {});
  assert.equal(b.wish(), "channel=beta chosen=41 press=91\n");
});

test("machine: a giant number left in the wish does not leave the button dead", async (t) => {
  const b = await box(t);
  fs.writeFileSync(path.join(b.dir, "updates-wish"), "channel=stable chosen=999999999999 press=999999999999\n");
  b.answer({ chosen: 2, press: 3 });
  await b.w.publish({ version: "1.3.0" });
  await apply(b.w.ctx, {});
  assert.equal(b.wish(), "channel=stable chosen=999999999999 press=4\n");
  await channelSet(b.w.ctx, { channel: "beta" });
  assert.equal(b.wish(), "channel=beta chosen=3 press=4\n");
});

test("machine: a channel changed by hand on the machine is shown, and written back", async (t) => {
  const b = await box(t);
  await channelSet(b.w.ctx, { channel: "stable" });
  b.answer({ chosen: 1, channel: "beta" });
  assert.equal(await channelNow(b), "beta");
  assert.equal(b.wish(), "channel=beta chosen=1 press=0\n");
});

test("machine: a switch that never reached the machine is corrected to what the machine follows", async (t) => {
  const b = await box(t);
  b.answer({ channel: "beta" });
  assert.equal(await channelNow(b), "beta");
});

test("machine: update does not undo a channel changed by hand that no screen has read yet", async (t) => {
  const b = await box(t);
  await channelSet(b.w.ctx, { channel: "stable" });
  b.answer({ chosen: 1, channel: "beta" });
  await b.w.publish({ version: "1.3.0", channel: "beta" });
  await apply(b.w.ctx, {});
  assert.equal(b.wish(), "channel=beta chosen=1 press=1\n");
});

test("machine: a choice the machine has not followed yet is not overruled, and nightly is not overruled by the machine", async (t) => {
  const b = await box(t);
  await channelSet(b.w.ctx, { channel: "beta" });
  b.answer({ chosen: 0, channel: "stable" });
  assert.equal(await channelNow(b), "beta");
  await channelSet(b.w.ctx, { channel: "stable" });
  await channelSet(b.w.ctx, { channel: "nightly" });
  b.answer({ chosen: 2, channel: "stable" });
  assert.equal(await channelNow(b), "nightly");
});

test("machine: check reads the feed against this server version, and status then shows what waits", async (t) => {
  const b = await box(t);
  b.answer();
  await b.w.publish({ version: "1.3.0", notes: "Faster" });
  const out = (await check(b.w.ctx, {})) as { available?: string };
  assert.equal(out.available, "1.3.0");
  assert.deepEqual(await status(b.w.ctx, {}), {
    current: "1.2.0",
    channel: "stable",
    available: "1.3.0",
    server: "idle",
  });
});

test("machine: update writes the wish with a new press number and does nothing else here", async (t) => {
  const b = await box(t);
  b.answer();
  await b.w.publish({ version: "1.3.0" });
  const out = (await apply(b.w.ctx, { to: "1.3.0" })) as { runId: string };
  assert.match(out.runId, /^run_/);
  assert.equal(b.wish(), "channel=stable chosen=0 press=1\n");
  await apply(b.w.ctx, {});
  assert.equal(b.wish(), "channel=stable chosen=0 press=2\n", "a second press is a new number");
  assert.deepEqual(b.w.backups.calls, []);
  assert.deepEqual(b.w.events, []);
  assert.deepEqual(await handlers["updates.history"](b.w.ctx, {}), { updates: [] });
});

test("machine: update keeps the signature and newer version checks, and needs stable or beta", async (t) => {
  const b = await box(t);
  b.answer();
  await b.w.publish({ version: "1.2.0" });
  await assert.rejects(async () => apply(b.w.ctx, {}), /already on 1\.2\.0/);
  await b.w.publish({ version: "1.3.0" });
  await assert.rejects(async () => apply(b.w.ctx, { to: "1.4.0" }), /1\.3\.0/);
  const signed = b.w.feed.answers.get("stable");
  assert.ok(signed);
  b.w.feed.answers.set("stable", { ...signed, manifest: signed.manifest.replace("1.3.0", "9.9.9") });
  await assert.rejects(async () => apply(b.w.ctx, {}), /signature/i);
  assert.equal(b.wish(), null);
  await channelSet(b.w.ctx, { channel: "nightly" });
  await b.w.publish({ version: "1.3.0", channel: "nightly" });
  await assert.rejects(async () => apply(b.w.ctx, {}), /stable or beta/);
  assert.equal(b.wish(), null);
});

test("machine: going back is refused plainly", async (t) => {
  const b = await box(t);
  b.answer();
  await assert.rejects(
    async () => rollback(b.w.ctx, { to: "1.1.0" }),
    /Going back is done on the server machine for now/,
  );
  assert.equal(b.wish(), null);
});
