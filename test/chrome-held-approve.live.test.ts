// A held send is approved from a signed-in device session, the way the panel does it: the person's own device session token calls tasks.act approve and the Gate lets the held call go (tasks.act refuses
// a person with no device, "device_required"). The same session cannot reach the Gate through the extension socket (lib/chrome-app.ts allowlist; test/chrome-direct.live.test.ts). The device comes from
// the session row (host/src/daemon/session.ts), never from anything the caller wrote.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boot, call, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { issueSessionToken } from "../host/src/daemon/session.ts";

/** This repo with the devices module live (device sessions are its rows), as test/chrome-direct.live.test.ts builds it. */
function codeRootWithDevicesLive(): string {
  const repo = fileURLToPath(new URL("..", import.meta.url));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-held-device-"));
  for (const name of fs.readdirSync(repo))
    if (name !== ".git" && name !== "host") fs.symlinkSync(path.join(repo, name), path.join(root, name));
  fs.mkdirSync(path.join(root, "host"));
  for (const name of fs.readdirSync(path.join(repo, "host")))
    if (name !== "modules.json") fs.symlinkSync(path.join(repo, "host", name), path.join(root, "host", name));
  const list = JSON.parse(fs.readFileSync(path.join(repo, "host/modules.json"), "utf8")) as {
    modules: { id: string; status: string }[];
  };
  const dev = list.modules.find((m) => m.id === "devices");
  assert.ok(dev);
  dev.status = "live";
  fs.writeFileSync(path.join(root, "host/modules.json"), JSON.stringify(list));
  return root;
}

let n = 0;
type Daemon = Awaited<ReturnType<typeof boot>>;
const ok = async <T>(d: Daemon, cap: string, input: Record<string, unknown>): Promise<T> => {
  const r = await call(d, cap, { idempotencyKey: `hd-${cap}-${++n}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data as T;
};

/** One call with a device session's own token, as the signed-in panel makes it. */
async function as(d: { url: string }, token: string, cap: string, input: unknown): Promise<{ status: number; data: unknown }> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: body.data ?? body };
}

test("a held send is approved with tasks.act from the person's own device session", async () => {
  const d = await boot(seededDir(), undefined, undefined, { codeRoot: codeRootWithDevicesLive() });
  try {
    await connect(d);
    const agent = await newAgent(d, "Drafter");
    const box = (
      await ok<{ mailbox: { id: string } }>(d, "mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" })
    ).mailbox;
    const threadId = (await ok<{ thread: { threadId: string } }>(d, "chat.start", { kind: "chat", agentIds: [agent.id] })).thread.threadId;
    await ok(d, "threads.set_mode", { threadId, mode: "auto" });
    await ok(d, "chat.post", {
      threadId,
      body: `TOOL mail_send ${JSON.stringify({
        mailboxId: box.id,
        to: [{ address: "dana@fox.test", name: "Dana Fox" }],
        subject: "Your engagement letter",
        text: "Dear Dana, the letter is attached.",
        idempotencyKey: "hd-send",
      })}`,
      mentions: [{ kind: "agent", id: agent.id }],
    });
    const hold = await waitFor(
      async () => {
        await d.hooks?.pump?.();
        return (
          (
            (await call(d, "gate.holds.list", { states: ["held"] })).data.holds as
              | Array<{ capName: string; taskId: string; actingFor?: string }>
              | undefined
          )?.find((h) => h.capName === "mail.send") ?? null
        );
      },
      40_000,
      () => hostLog(d),
    );
    assert.ok(hold.actingFor, "the hold says whom the agent acts for: that person approves it");

    // the person signs in on a device (a device row and its session, as identity.pair_redeem records them) and approves with that session's token
    const now = Date.now();
    d.db!.run(
      `INSERT INTO devices_device (id, person, name, class, epoch, lastSeenAt, location, revokedAt, version, updated_at, deleted_at) VALUES ('dev_panel', ?, 'Chrome', 'desktop', 0, ?, NULL, NULL, 0, ?, NULL)`,
      hold.actingFor,
      now,
      now,
    );
    d.db!.run(
      `INSERT INTO devices_session (id, person, kind, principal_kind, device_id, started_at, last_seen_at, location, revoked_at) VALUES ('ses_panel', ?, 'device', 'person', 'dev_panel', ?, ?, NULL, NULL)`,
      hold.actingFor,
      now,
      now,
    );
    const token = issueSessionToken(d.db!, "ses_panel");
    const { digest } = (await as(d, token, "tasks.get", { taskId: hold.taskId })).data.task; // the card the panel read
    const approved = await as(d, token, "tasks.act", { taskId: hold.taskId, action: "approve", digest, idempotencyKey: "hd-approve" });
    // past the device check and into the release: this Space has no verified sending domain, so the released mail.send itself says so. Exactly that failure, not a 200 and not any other error
    assert.equal(approved.status, 422, JSON.stringify(approved.data));
    const err = (approved.data as { error?: { code?: string; message?: string } }).error;
    assert.equal(err?.code, "validation.precondition_failed");
    assert.equal(err?.message, "No verified Resend sending domain. Add and verify one in Console, Comms.");
    // the same device session has no way to the Gate through the extension socket (test/chrome-direct.live.test.ts), so this is the web app's own session
  } finally {
    await d.stop();
  }
});
