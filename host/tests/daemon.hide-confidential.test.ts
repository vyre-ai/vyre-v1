// The Space switch "Hide confidential info from AI" on a booted daemon: only somebody who manages the Space's rules changes it, and while it is
// on an agent reading a chat gets the words without the password, while the person reads their own message whole.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore, CORE_SPACE } from "../../fixtures/seed/core/index.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { Daemon } from "../src/daemon/daemon.ts";

const KEY = { key: "gate-test-seal-key-0123456789abcdef", keyId: "k1" };
const OLIVIA = "usr_olivia"; // the owner
const SANA = "usr_sana"; // a member
const AGENT = "agt_scout";
const PASS = "Blue-Harbor-42";
const SWITCH = "privacy.hide_confidential";

const made: string[] = [];
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

function seededDir(): string {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-daemon-hide-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  made.push(dir);
  return dir;
}

type As = "owner" | "member" | "agent";
async function boot(dir: string): Promise<Daemon> {
  let token = "";
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "hide-test",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') }),
    sealKey: KEY,
    vault: { secret: async () => { throw new Error("no such item"); }, signRs256: async () => "" },
    seams: {
      files: { read: () => Promise.reject(new Error("no files")) },
      blobs: { put: () => Promise.reject(new Error("no blobs")) },
      members: { emails: () => Promise.resolve([]) },
    },
    session: (h) => {
      if (h["authorization"] !== `Bearer ${token}`) return null;
      if (h["x-test-as"] === "agent") return { space: CORE_SPACE, principal: { kind: "agent", id: AGENT }, actingFor: OLIVIA, device: "test-device" };
      return { space: CORE_SPACE, principal: { kind: "person", id: h["x-test-as"] === "member" ? SANA : OLIVIA }, device: "test-device" };
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, tick: 3_600_000 },
  });
  token = d.token;
  return d;
}

async function call(d: Daemon, p: string, body: unknown, as: As = "owner"): Promise<{ status: number; text: string }> {
  const r = await fetch(`${d.url}${p}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${d.token}`, "x-test-as": as },
    body: JSON.stringify(body),
  });
  return { status: r.status, text: await r.text() };
}
const value = async (d: Daemon): Promise<{ value: boolean; floor?: boolean; changedAt?: number }> =>
  (JSON.parse((await call(d, "/v1/settings/get", { key: SWITCH })).text) as { data: { row: { value: boolean; floor?: boolean; changedAt?: number } } }).data.row;

test("it is off by default, and a member or an agent cannot turn it off", async () => {
  const d = await boot(seededDir());
  try {
    assert.equal((await value(d)).value, false);
    assert.equal((await call(d, "/v1/settings/set_space", { key: SWITCH, value: true })).status, 200);
    assert.equal((await value(d)).value, true);
    assert.equal(typeof (await value(d)).changedAt, "number");
    for (const as of ["member", "agent"] as const) {
      const tries: [string, unknown][] = [
        ["/v1/settings/set_space", { key: SWITCH, value: false }],
        ["/v1/settings/reset_space", { key: SWITCH }],
        ["/v1/settings/floor_set", { key: SWITCH, floor: false }],
      ];
      for (const [p, body] of tries) {
        const r = await call(d, p, body, as);
        assert.ok(r.status === 403, `${as} ${p} ${r.status} ${r.text}`);
        assert.equal((await value(d)).value, true, `${as} ${p}`);
      }
    }
    // the owner's lock holds against a later turning off
    assert.equal((await call(d, "/v1/settings/floor_set", { key: SWITCH, floor: true })).status, 200);
    assert.notEqual((await call(d, "/v1/settings/set_space", { key: SWITCH, value: false })).status, 200);
    assert.equal((await value(d)).value, true);
  } finally {
    await d.stop();
  }
});

test("while it is on an agent reads a chat without the password; off, and for the person, the words are whole", async () => {
  const d = await boot(seededDir());
  try {
    const made = await call(d, "/v1/chat/start", { kind: "chat", agentIds: [], personId: SANA, idempotencyKey: "hide-thread-1" });
    assert.equal(made.status, 200, made.text);
    const threadId = /thr_[a-z0-9_]+/.exec(made.text)![0];
    const posted = await call(d, "/v1/chat/post", { threadId, body: `the password is ${PASS}`, idempotencyKey: "hide-post-1" });
    assert.equal(posted.status, 200, posted.text);
    const read = async (as: As): Promise<string> => {
      const r = await call(d, "/v1/chat/messages/list", { threadId }, as);
      assert.equal(r.status, 200, `${as} ${r.text}`);
      return r.text;
    };
    assert.ok((await read("agent")).includes(PASS), "off: nothing is hidden");
    assert.equal((await call(d, "/v1/settings/set_space", { key: SWITCH, value: true })).status, 200);
    assert.ok(!(await read("agent")).includes("Harbor"), "on: the agent gets no password");
    const own = await read("owner");
    assert.ok(own.includes(PASS), "the person reads it whole");
    assert.ok(!own.includes('"passwordHidden":true'), "a message from before the switch is not claimed as hidden");
    const later = await call(d, "/v1/chat/post", { threadId, body: `password: ${PASS}`, idempotencyKey: "hide-post-2" });
    assert.equal(later.status, 200, later.text);
    assert.ok((await read("owner")).includes('"passwordHidden":true'), "one sent after it says so");
    assert.ok((await read("owner")).includes('"modelSaw":"password: [password hidden]"'), "and what the model was given can be opened");
  } finally {
    await d.stop();
  }
});

test("a person turns hiding off for one chat and everyone reading it is told; an agent cannot; the owner's lock overrides", async () => {
  const d = await boot(seededDir());
  try {
    assert.equal((await call(d, "/v1/settings/set_space", { key: SWITCH, value: true })).status, 200);
    const made = await call(d, "/v1/chat/start", { kind: "chat", agentIds: [], personId: SANA, idempotencyKey: "hide-thread-2" });
    const threadId = /thr_[a-z0-9_]+/.exec(made.text)![0];
    const state = async (as: As) => (JSON.parse((await call(d, "/v1/threads/hiding", { threadId }, as)).text) as { data: { hides: boolean; mayTurn: boolean } }).data;
    const told = async (as: As) => (await call(d, "/v1/threads/get", { threadId }, as)).text.includes('"hidingOff":true');
    assert.deepEqual([(await state("member")).hides, (await state("member")).mayTurn], [true, true]);
    const byAgent = await call(d, "/v1/threads/hiding_set", { threadId, off: true }, "agent");
    assert.equal(byAgent.status, 403, byAgent.text);
    assert.equal((await state("owner")).hides, true);
    const off = await call(d, "/v1/threads/hiding_set", { threadId, off: true }, "member");
    assert.equal(off.status, 200, off.text);
    assert.equal((await state("owner")).hides, false);
    assert.ok(await told("owner"), "the other person in the chat is told");
    assert.ok((await call(d, "/v1/threads/list", { kind: ["chat"], mine: true }, "member")).text.includes('"hidingOff":true'), "the chat list says it too, which is what the screens draw from");
    await call(d, "/v1/chat/post", { threadId, body: `password: ${PASS}`, idempotencyKey: "hide-post-off" }, "member");
    const own = (await call(d, "/v1/chat/messages/list", { threadId }, "member")).text;
    assert.ok(own.includes(PASS) && !own.includes('"passwordHidden":true'), "nothing sent while off is claimed hidden");
    assert.equal((await call(d, "/v1/settings/floor_set", { key: SWITCH, floor: true })).status, 200);
    assert.equal((await state("owner")).hides, true);
    assert.ok(!(await told("owner")));
    assert.equal((await call(d, "/v1/threads/hiding_set", { threadId, off: true }, "member")).status, 403);
  } finally {
    await d.stop();
  }
});
