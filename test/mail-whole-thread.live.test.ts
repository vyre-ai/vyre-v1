// A letter opened by its address shows the whole thread in 2.0 Mail, and so does an old conversation address: the real server, the real reads.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../fixtures/seed/core/index.ts";
import { fakePlatform } from "../host/src/platform/index.ts";
import type { FetchFn } from "../host/src/platform/probes.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../host/src/daemon/daemon.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { maps } from "../ui/src/v2/mail/live.ts";
import { createModel } from "../ui/src/v2/mail/model.ts";
import { mailArrives } from "./mail-arrives-kit.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const PEOPLE = ["usr_olivia", "usr_noah"];
const made: string[] = [];
test.after(() => made.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
async function boot(): Promise<Daemon> {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-thread-"));
  made.push(dir);
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({
      os: "linux",
      hostname: "thread",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    session: (h) => {
      const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
      return PEOPLE.includes(id) ? { space: "spc_core", principal: { kind: "person", id }, device: "mac" } : null;
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
}
async function call(
  d: Daemon,
  cap: string,
  input: Record<string, unknown>,
  who: string,
): Promise<{ status: number; data: unknown }> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: body.data ?? body };
}


let n = 0;
const as = async (d: Daemon, cap: string, input: Record<string, unknown>): Promise<unknown> => {
  const r = await call(d, cap, input, "usr_olivia");
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
};

/** What the 2.0 Mail window shows when it is opened at this address. */
async function opened(d: Daemon, id: string): Promise<string> {
  const clock = createTestClock();
  const m = createModel({ data: createLiveProvider({ call: (cap, input) => as(d, cap, input as Record<string, unknown>) }, maps, clock), onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, now: () => clock.now(), later: () => undefined }, { view: "mail", start: [], id });
  await m.settle();
  return m.html().replace(/<[^>]*>/g, " ");
}

test("a letter and an old conversation address both open the whole thread", async () => {
  const d = await boot();
  try {
    const box = (await as(d, "mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space", idempotencyKey: "box" })) as { mailbox: { id: string } };
    const arrive = async (rfc: string, text: string, more: Record<string, unknown>): Promise<{ messageId: string; conversationId: string }> =>
      (await mailArrives(d, async () =>
        as(d, "mail.ingest", { source: "imap", mailboxId: box.mailbox.id, providerId: rfc, rfcMessageId: `<${rfc}@fox.test>`, direction: "in", from: { address: "dana@fox.test", name: "Dana Fox" }, to: [{ address: "hello@acme.test" }], subject: "Engagement papers", text, receivedAt: Date.now() + ++n, idempotencyKey: rfc, ...more }),
      )) as { messageId: string; conversationId: string };
    const first = await arrive("dana-1", "Here is the first letter.", {});
    const second = await arrive("dana-2", "And one more thing.", { headers: { "in-reply-to": "<dana-1@fox.test>" } });
    await d.hooks?.pump?.();

    const letter = await opened(d, second.messageId);
    assert.match(letter, /Here is the first letter.*And one more thing/s);
    const conversation = await opened(d, first.conversationId);
    assert.match(conversation, /Here is the first letter.*And one more thing/s);
  } finally {
    await d.stop();
  }
});
