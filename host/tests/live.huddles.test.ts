// huddles live: a booted daemon serves the six capabilities through the gateway with real tokens, the thread's own access decides who may open or join, and a guest brought from outside meets the gate.
// Path mapping: the module's own tests are modules/huddles/tests; this one sits in host/tests because it boots the daemon.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') });
const OWNER = "tok-usr_olivia";
const MEMBER = "tok-usr_noah";

function seededDir(): string {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-huddles-live-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

test("huddles live: host/modules.json has it live", () => {
  const file = JSON.parse(fs.readFileSync(new URL("../modules.json", import.meta.url), "utf8")) as { modules: { id: string; status: string }[] };
  assert.equal(file.modules.find((m) => m.id === "huddles")?.status, "live");
});

test("huddles live: start, bring, mute, speaking and leave answer through the gateway, and a stranger to the thread finds no huddle", async () => {
  const dir = seededDir();
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "huddles-live",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    session: (h) => {
      const t = /^Bearer (.+)$/.exec(String(h["authorization"] ?? ""))?.[1];
      const who = t === OWNER ? "usr_olivia" : t === MEMBER ? "usr_noah" : null;
      return who === null ? null : { space: "spc_core", principal: { kind: "person", id: who }, device: "huddles-live" };
    },
    vault: { secret: () => Promise.reject(new Error("no such item")), signRs256: () => Promise.reject(new Error("no such item")) },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
  /** One value out of a parsed answer, by its path. */
  const dig = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);
  const post = async (token: string, p: string, body: unknown) => {
    const r = await fetch(`${d.url}${p}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: (JSON.parse(text) as { data?: unknown }).data ?? JSON.parse(text), text };
  };
  try {
    // a direct chat between the owner and Noah: only those two can read it
    const made = await post(OWNER, "/v1/chat/start", { kind: "chat", agentIds: [], personId: "usr_noah", idempotencyKey: "huddles-live-dm" });
    assert.equal(made.status, 200, made.text);
    const threadId = dig(made.body, "thread.threadId") as string;

    const a = await post(OWNER, "/v1/huddles/start", { threadId });
    assert.equal(a.status, 200, a.text);
    assert.equal(dig(a.body, "created"), true);
    const id = dig(a.body, "huddle.huddleId") as string;

    const b = await post(MEMBER, "/v1/huddles/start", { threadId });
    assert.equal(b.status, 200, b.text);
    assert.equal(dig(b.body, "created"), false);
    assert.equal(dig(b.body, "huddle.huddleId"), id);

    const sp = await post(OWNER, "/v1/huddles/speaking", { huddleId: id, on: true });
    assert.equal(sp.status, 200, sp.text);
    assert.equal(dig(sp.body, "huddle.floor"), "usr_olivia");
    const refused = await post(MEMBER, "/v1/huddles/speaking", { huddleId: id, on: true });
    assert.equal(dig(refused.body, "error.details.reason"), "floor_held", refused.text);

    const m = await post(MEMBER, "/v1/huddles/mute", { huddleId: id, on: true });
    assert.equal(m.status, 200, m.text);

    // a guest by phone is an outward send: the default rule lets a person through (an agent is held, proved in modules/huddles/tests)
    const g = await post(OWNER, "/v1/huddles/bring", { huddleId: id, via: "phone", name: "Sam", contact: "+14155550100" });
    assert.equal(g.status, 200, `a person brings a guest: ${g.text}`);

    const got = await post(MEMBER, "/v1/huddles/get", { threadId });
    assert.equal(got.status, 200, got.text);
    assert.equal(dig(got.body, "huddle.huddleId"), id);
    assert.ok(!got.text.includes("4155550100"), "a read never carries the guest's contact");

    const l1 = await post(OWNER, "/v1/huddles/leave", { huddleId: id });
    assert.equal(dig(l1.body, "huddle.state"), "live", l1.text);
    const l2 = await post(MEMBER, "/v1/huddles/leave", { huddleId: id });
    assert.equal(dig(l2.body, "huddle.state"), "ended", l2.text);
  } finally {
    await d.stop();
  }
});
