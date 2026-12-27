// The first start of a new version writes a note that the data is in its format, and waits until the disk has it. A slow disk held everybody up for close to a second there (27 Dec 2026). Here the disk
// answers when the test says so: meanwhile people are served, a stop is kept, and the older note stays whole.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { clearInfo, leaveWord, loadConfig, pathsFor } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import { DATA_FORMAT, markCleanStop, markDataFormat, readDataFormat } from "../src/daemon/upgrade-backup.ts";
import { caddyFetch, machine, seededDirFrom } from "./daemon-boot-rig.ts";

const seededDir = seededDirFrom(bootCore);
const mark = (root: string): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(root, "data-format"), "utf8")) as Record<string, unknown>;

/** The disk answers a wait for the note only when `answer` is called. `asked` resolves once the note waits. A wait on the main thread, which nothing could be served in, fails the test. */
async function slowDisk(t: TestContext, root: string): Promise<{ asked: Promise<void>; answer: (e?: Error) => void }> {
  const probe = await fs.promises.open(os.devNull, "r");
  const handle = Object.getPrototypeOf(probe) as { sync(): Promise<void> };
  await probe.close();
  let ask = (): void => {};
  const asked = new Promise<void>((r) => (ask = r));
  let answer: (e?: Error) => void = () => {};
  const answered = new Promise<void>((yes, no) => (answer = (e) => (e ? no(e) : yes())));
  const real = handle.sync;
  t.mock.method(handle, "sync", async function (this: { sync(): Promise<void> }) {
    if (fs.readdirSync(root).includes("data-format.started")) {
      ask();
      await answered;
    }
    return real.call(this);
  });
  return { asked, answer };
}

const begin = (dir: string, port: number, onStopped: () => void = () => {}): ReturnType<typeof startDaemon> =>
  startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", String(port), "--address", "space.example.com"], {}, "1.2.3"),
    platform: machine(dir),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000 },
    onStopped,
  });

test("while the disk is slow with the note of a first start, people are served, and a stop asked for then is done", { timeout: 60_000 }, async (t) => {
  const dir = seededDir();
  const disk = await slowDisk(t, dir);
  // The server takes its own port, and this asks for it before startDaemon returns: the start is still waiting for the disk then.
  const listeners: net.Server[] = [];
  const listen = net.Server.prototype.listen;
  t.mock.method(net.Server.prototype, "listen", function (this: net.Server, ...args: Parameters<typeof listen>) {
    listeners.push(this);
    return listen.apply(this, args);
  });
  let stopped = (): void => {};
  const gone = new Promise<void>((r) => (stopped = r));
  let starting: ReturnType<typeof startDaemon> | null = null;
  try {
    starting = begin(dir, 0, () => stopped());
    await Promise.race([disk.asked, starting.then(() => assert.fail("the start did not wait for the disk"))]);
    const ports = listeners.map((l) => l.address()).flatMap((at) => (at && typeof at === "object" ? [at.port] : []));
    assert.equal(ports.length, 1, "one server listens");
    const port = ports[0];
    assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200, "served while the disk is busy");
    assert.equal(readDataFormat(dir), 1, "the note is not there before the disk has it");
    const token = fs.readFileSync(pathsFor(dir).adminToken, "utf8").trim();
    const stop = await fetch(`http://127.0.0.1:${port}/local/daemon/stop`, { method: "POST", headers: { authorization: `Bearer ${token}`, connection: "close" } });
    assert.equal(stop.status, 202);
    await stop.text();
    disk.answer();
    await starting;
    await Promise.race([gone, new Promise((_, no) => setTimeout(() => no(new Error("the stop was forgotten")), 20_000).unref())]);
    assert.equal(readDataFormat(dir), DATA_FORMAT);
    assert.equal(typeof mark(dir)["cleanHead"], "number", "it stopped cleanly");
  } finally {
    disk.answer();
    await (await starting)?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a whole start on a disk that fails with the note fails too, and leaves the folder as the older version's", { timeout: 60_000 }, async (t) => {
  const dir = seededDir();
  const disk = await slowDisk(t, dir);
  let up: Awaited<ReturnType<typeof startDaemon>> | null = null;
  try {
    const failed = assert.rejects(
      begin(dir, 0).then((d) => void (up = d)),
      /the disk is gone/,
    );
    await disk.asked;
    disk.answer(new Error("the disk is gone"));
    await failed;
    assert.equal(readDataFormat(dir), 1);
  } finally {
    await (up as Awaited<ReturnType<typeof startDaemon>> | null)?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a stop during the wait writes the newer note, and the late one does not write over it", async (t) => {
  const dir = seededDir();
  try {
    await markDataFormat(dir, 1);
    markCleanStop(dir, 2);
    const disk = await slowDisk(t, dir);
    const late = markDataFormat(dir, 3);
    await disk.asked;
    markCleanStop(dir, 4);
    disk.answer();
    await late;
    assert.equal(mark(dir)["at"], 4);
    assert.equal(typeof mark(dir)["cleanHead"], "number");
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith("data-format")), ["data-format"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a disk that fails leaves the older note as it was, and the start says so", async (t) => {
  const dir = seededDir();
  try {
    await markDataFormat(dir, 1);
    markCleanStop(dir, 2);
    const before = mark(dir);
    const disk = await slowDisk(t, dir);
    const failing = markDataFormat(dir, 3);
    await disk.asked;
    disk.answer(new Error("the disk is gone"));
    await assert.rejects(failing, /the disk is gone/);
    assert.deepEqual(mark(dir), before);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith("data-format")), ["data-format"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the word who has the folder is written once, not over itself at every step of a start", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-word-"));
  try {
    const p = pathsFor(dir);
    const write = t.mock.method(fs, "writeFileSync");
    leaveWord(p);
    leaveWord(p);
    assert.equal(write.mock.callCount(), 1);
    leaveWord(p, process.pid + 1);
    assert.equal(write.mock.callCount(), 2, "another process");
    clearInfo(p);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
