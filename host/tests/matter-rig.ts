// The server, the two agents and the mailbox that the tests of one matter, one agent share.
import { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";
import type { FetchLike } from "../src/ctx/http.ts";

export const NUM = "num_matter00000000001";
export const TO = "+14155550100";
export const NOAH = "tok-noah";
export const SCOUT = "tok-scout";
export const HELPER = "tok-helper";

const made: string[] = [];
after(() => made.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

export function dataDir(): string {
  const core = bootCore();
  core.store.appendBatch([
    { id: "evt_matter_num", type: "resource.created", sv: 1, trace_id: "2".repeat(32), actor: "svc_seed", vis: "space", entity: "resource", entity_id: NUM, payload: { id: NUM, type: "number", parent_id: null, label: 0, owner_id: "usr_olivia", holds: 0 } } as never,
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-matter-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  made.push(dir);
  return dir;
}

export function server(dir: string, sent: { texts: number; refuse?: boolean }): Promise<Daemon> {
  const http: FetchLike = async (url, init) => {
    const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: () => Promise.resolve(JSON.stringify(body)) });
    if (init?.method === "POST" && /twilio.*Messages\.json/.test(String(url))) return sent.refuse ? reply(400, { code: 21211 }) : reply(201, { sid: `SM${++sent.texts}`, status: "sent" });
    if (init?.method === "POST" && String(url) === "https://api.resend.com/emails") return reply(200, { id: "re_1" });
    return reply(404, {});
  };
  const who: Record<string, { kind: "person" | "agent"; id: string }> = {
    [NOAH]: { kind: "person", id: "usr_olivia" },
    [SCOUT]: { kind: "agent", id: "agt_scout" },
    [HELPER]: { kind: "agent", id: "agt_helper" },
  };
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--address", "space.example.com"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "matter-live",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') }),
    http,
    vault: { secret: async (h: string) => (/Resend/.test(h) ? "re_live_key" : /Twilio_Account/.test(h) ? "AC1" : "tok"), signRs256: async () => "" },
    session: (h: Record<string, unknown>) => {
      const p = who[/^Bearer (.+)$/.exec(String(h["authorization"] ?? ""))?.[1] ?? ""];
      return p ? { space: "spc_core", principal: p, device: "matter-live", ...(p.kind === "agent" ? { actingFor: "usr_olivia" } : {}) } : null;
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 200, tick: 200 },
  } as never);
}

export interface Answer {
  status: number;
  data: Record<string, unknown>;
  error?: { code: string; message?: string };
}
export const call = async (d: Daemon, p: string, body: unknown, token: string): Promise<Answer> => {
  const r = await fetch(`${d.url}${p}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const j = JSON.parse(await r.text()) as { data?: Record<string, unknown>; error?: Answer["error"] };
  return { status: r.status, data: j.data ?? {}, ...(j.error ? { error: j.error } : {}) };
};
export const ok = async (d: Daemon, p: string, body: unknown): Promise<Record<string, unknown>> => {
  const r = await call(d, p, body, NOAH);
  assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.error)}`);
  return r.data;
};
export const text = (d: Daemon, token: string, n: string): Promise<Answer> =>
  call(d, "/v1/telephony/send_sms", { numberId: NUM, to: TO, body: `Your visit is at ten (${n})`, idempotencyKey: n }, token);
export const open = async (d: Daemon): Promise<{ taskId: string }[]> => (await ok(d, "/v1/gate/holds/list", { states: ["held"] }))["holds"] as { taskId: string }[];

export const yes = async (d: Daemon, taskId: unknown): Promise<Answer> => {
  const { digest } = (await ok(d, "/v1/tasks/get", { taskId }))["task"] as { digest?: string };
  return call(d, "/v1/tasks/act", { taskId, action: "approve", digest }, NOAH);
};
/** The words on the card a person reads. */
export const card = async (d: Daemon, taskId: unknown): Promise<string> => JSON.stringify(await ok(d, "/v1/tasks/get", { taskId }));

/** A mailbox both agents may send from. */
export async function mailbox(d: Daemon): Promise<(token: string, to: string, subject: string) => Promise<Answer>> {
  const box = await ok(d, "/v1/mail/mailbox/create", { kind: "shared", title: "Hello", address: "hello@mail.vyre.test", provider: "inbound_only", privacy: "space", idempotencyKey: "mb-1" });
  const mailboxId = (box["mailbox"] as { id: string }).id;
  d.db!.run(`INSERT INTO mail_domain (id, name, provider, spf, dkim, dmarc, verified, "isDefault", records, "checkedAt", version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, "dom_mailvyretest", "mail.vyre.test", "resend", "pass", "pass", "pass", 1, 1, "[]", Date.now(), 1, Date.now(), null);
  for (const id of ["agt_scout", "agt_helper"]) await ok(d, "/v1/access/share", { resource: { type: "mailbox", id: mailboxId }, subject: { kind: "agent", id }, level: "use", idempotencyKey: `mb-${id}` });
  let n = 0;
  return (token, to, subject) => call(d, "/v1/mail/send", { mailboxId, to: [{ address: to }], subject, text: "Hello there", idempotencyKey: `m${++n}` }, token);
}

export async function setUp(d: Daemon): Promise<void> {
  d.db!.run(`INSERT INTO telephony_number (id, e164, title, capabilities, state, "twilioSid", version) VALUES (?,?,?,?,?,?,?)`, NUM, "+14155550199", "Main", '["sms","voice"]', "active", "PN1", 1);
  // a held text is only let go if the agent can read the number it goes from
  for (const id of ["agt_scout", "agt_helper"]) await ok(d, "/v1/access/share", { resource: { type: "number", id: NUM }, subject: { kind: "agent", id }, level: "view", idempotencyKey: `num-${id}` });
  await ok(d, "/v1/settings/set_space", { key: "contacts.sms_requires_consent", value: false });
  await ok(d, "/v1/settings/set_space", { key: "send.window", value: "any" });
  await ok(d, "/v1/settings/set_space", { key: "telephony.send_window", value: { days: [1, 2, 3, 4, 5, 6, 7], startHour: 0, endHour: 24, zone: "recipient" } });
}

/** A card that says nothing about anybody else writing: the matter was not left behind. */
export const clean = async (d: Daemon, r: Answer): Promise<void> => {
  assert.equal(r.data["status"], "held", JSON.stringify(r));
  assert.doesNotMatch(await card(d, r.data["taskId"]), /is writing, or wrote/);
};
