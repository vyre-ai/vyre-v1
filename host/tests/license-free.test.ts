// Who is one person on their own computer, and that what waited is told when it becomes so.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isOwnComputer, onePerson } from "../src/license-free.ts";
import type { OwnComputer } from "../src/license-free.ts";
import { createDaemonLicense } from "../src/license-daemon.ts";
import { ed25519Pair } from "../../kernel/src/seal/index.ts";

test("a Mac or a Windows computer that answers only to itself is somebody\x27s own, a server is not", () => {
  const own: OwnComputer = { os: "darwin", host: "127.0.0.1" };
  const not = (c: Partial<OwnComputer>): boolean => !isOwnComputer({ ...own, ...c });
  assert.deepEqual([not({}), not({ os: "win32" }), not({ host: "::1" }), not({ peerKind: "desktop" })], [false, false, false, false]);
  assert.deepEqual([not({ os: "linux" }), not({ host: "0.0.0.0" }), not({ host: "192.168.1.4" }), not({ peerKind: "server" }), not({ os: "other" })], [true, true, true, true, true]);
});

type P = { id: string; kind: string; status?: string };
const alone = (people: P[], coming: string[] = []): boolean =>
  onePerson({ allPrincipals: () => people, info: () => null, principal: (id) => people.find((p) => p.id === id) }, { all: () => coming.map((id) => ({ id })) });
const olivia = { id: "usr_o", kind: "person", status: "active" };

test("everybody who can be here counts: a guest, and who is on the way in", () => {
  assert.equal(alone([]), true, "before the first person is in");
  assert.equal(alone([olivia, { id: "agt_1", kind: "agent", status: "active" }, { id: "usr_x", kind: "person", status: "suspended" }]), true);
  assert.equal(alone([olivia, { id: "usr_g", kind: "person", status: "active" }]), false);
  assert.equal(alone([olivia], ["usr_new"]), false, "accepted, not in yet");
  assert.equal(alone([olivia], ["usr_o"]), true, "the same person twice is one");
  assert.equal(alone([olivia, { id: "usr_x", kind: "person", status: "suspended" }], ["usr_x"]), true, "put out again while on the way in");
});

test("when the second person is gone, what waited for a license is told once", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-license-free-"));
  const told: string[] = [];
  let one = false;
  const lic = createDaemonLicense({
    dir, rootKey: "r".repeat(32), clock: { now: () => 1_760_000_000_000 }, version: "2.0.0", seats: () => 1, free: () => one, env: {},
    fetch: async () => Promise.reject(new Error("offline")), send: async () => Promise.reject(new Error("offline")),
    build: { kind: "development", vyreKey: ed25519Pair().pub }, changed: async (s) => void told.push(s),
  });
  try {
    await lic.renewTick();
    assert.deepEqual(told, []);
    one = true;
    await lic.renewTick();
    await lic.renewTick();
    assert.deepEqual(told, ["free"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
