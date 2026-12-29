// P-H_04: the Gate on a booted daemon. vyred boots the seeded core Space with the Gate module live; the invoke pipeline asks the Gate hook (host/src/daemon/gate-hook.ts, wrapped in
// withGateNesting) about every gated act.
//   - an agent's mail.send is held once: the call answers 202 with the hold's task, the provider is not reached, one hold row exists
//   - a person approves with the sealed token; gate.release re-invokes the send as the agent with that token; the send runs once and its provider call (resend.send_email, also a `send`
//     act, over the real Resend module and a recorded fake network) is not held again
//   - a person's own send is not held at all
//   - a token minted for another payload does not release anything
// mail.send's body is a test handler (the mail module is not live here); everything else is the real pipeline, registry, Gate module, kernel authorize and Resend module.
import test from "node:test";
import { isSystemCall } from "../../lib/trust.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore, CORE_SPACE } from "../../fixtures/seed/core/index.ts";
import { createCtxSeal } from "../src/ctx/seal.ts";
import type { FetchLike } from "../src/ctx/http.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import { registry } from "../../generated/registry.ts";
import { resolveResource } from "../src/routes/resource.ts";
import { createGateHook, moduleWhens, whenHolds } from "../src/daemon/gate-hook.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";
import type { Daemon } from "../src/daemon/daemon.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";

const KEY = { key: "gate-test-seal-key-0123456789abcdef", keyId: "k1" };
const MAILBOX = "mbx_hello";
const TASK = "tsk_a1b2c3"; // a seeded task resource for the access grants; each hold opens its own real task (heldTask)
const AGENT = "agt_scout";
const OLIVIA = "usr_olivia";
const SANA = "usr_sana"; // a member

const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p));
let n = 0;
const ev = (type: string, entity: string, id: string, payload: unknown) => ({
  id: `evt_gatetest_${String(++n).padStart(4, "0")}`,
  type,
  sv: 1,
  trace_id: "c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0",
  actor: "svc_seed",
  vis: "space" as const,
  entity,
  entity_id: id,
  payload,
});

/** The seeded core Space plus what a send needs: a mailbox, the task the stub tasks module names, and grants that let the agent use the mailbox and the Space (its provider call). */
function seededDir(): string {
  const core = bootCore();
  const res = (id: string, type: string) =>
    ev("resource.created", "resource", id, { id, type, parent_id: CORE_SPACE, label: 0, owner_id: OLIVIA, holds: 0 });
  const grant = (id: string, type: string, rid: string, who = AGENT, level = "use") =>
    ev("grant.created", "grant", id, {
      id,
      subject_kind: "actor",
      subject_id: who,
      resource_type: type,
      resource_id: rid,
      level,
      by: OLIVIA,
    });
  for (const r of core.store.appendBatch([
    res(MAILBOX, "mailbox"),
    res(TASK, "task"),
    grant("gr_scout_mbx", "mailbox", MAILBOX),
    grant("gr_scout_spc", "space", CORE_SPACE),
    grant("gr_sana_mbx", "mailbox", MAILBOX, SANA),
    grant("gr_sana_spc", "space", CORE_SPACE, SANA),
  ])) {
    assert.ok(r.ok, "seed event accepted");
  }
  const dir = tmp("vyre-daemon-gate-");
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}
function machine(dir: string) {
  return fakePlatform({
    os: "linux",
    hostname: "gate-test",
    free: 80e9,
    commands: {
      [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
      "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
      "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
    },
  });
}
const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });

/** Resend as recorded: one accepted email per POST /emails. */
function resend() {
  const emails: string[] = [];
  const fetch: FetchLike = async (url, init) => {
    const ok = (body: unknown) => ({
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve(JSON.stringify(body)),
    });
    if ((init?.method ?? "GET") === "POST" && url === "https://api.resend.com/emails") {
      emails.push(init?.body ?? "");
      return ok({ id: `re_${emails.length}` });
    }
    return { status: 404, headers: { get: () => null }, text: () => Promise.resolve("{}") };
  };
  return { emails, fetch };
}

const SEND = (key: string) => ({
  mailboxId: MAILBOX,
  to: [{ address: "pat@acme.test" }],
  subject: "Hello",
  text: "Hi Pat",
  idempotencyKey: key,
});
/** who the send body ran as, per call */
const ranAs: { cap: string; principal: string; actingFor: string | undefined; run: string | undefined; trusted: boolean }[] = [];
/** the step's mark the send body got, per call */
const marks: (string | undefined)[] = [];
const sendHandler = (async (
  ctx: {
    principal: { id: string };
    actingFor?: string;
    run?: string;
    once?: string;
    depth?: number;
    forwarded?: boolean;
    call(cap: string, input: unknown): Promise<unknown>;
  },
  input: { subject: string; text: string; idempotencyKey: string },
) => {
  marks.push(ctx.once);
  ranAs.push({ cap: "mail.send", principal: ctx.principal.id, actingFor: ctx.actingFor, run: ctx.run, trusted: isSystemCall(ctx as never) });
  const out = (await ctx.call("resend.send_email", {
    mailboxId: MAILBOX,
    from: "maya@vyre.test",
    to: ["pat@acme.test"],
    subject: input.subject,
    text: input.text,
    idempotencyKey: `${input.idempotencyKey}:out`,
  })) as { providerId: string };
  return { status: "sent", messageId: "eml_a1b2c3", providerId: out.providerId };
}) as never;

/** A step of an automation that is set to ask first: it sends the mail with the mark the engine gave the step. */
const stepCap = {
  name: "example.step", v: 1, permission: null, level: "view", resource: { type: "space" }, idempotency: "natural", effects: "read", risk: "low",
  emits: [], examples: [], surfaces: {}, input: {}, output: {}, errors: [], summary: "Sends a mail as a step",
} as unknown as CapabilityDef;
const stepRoute = { method: "POST", path: "/v1/example/step", cap: "example.step", v: 1, effects: "read" as const };
const stepHandler = (async (ctx: { call(cap: string, input: unknown, opts: unknown): Promise<unknown> }) =>
  ctx.call("mail.send", SEND("run_a:mail:1"), { step: { automationId: "aut_a1b2c3", nodeId: "mail", defHash: "h", ask: true, once: "run_a:mail" } })) as never;

async function boot(dir: string, net: ReturnType<typeof resend>): Promise<Daemon> {
  let token = "";
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: machine(dir),
    fetch: caddyFetch,
    http: net.fetch,
    sealKey: KEY,
    vault: {
      secret: async (h) => {
        if (h === "#Resend_Key") return "re_live_key";
        throw new Error("no such item");
      },
      signRs256: async () => "",
    },
    seams: {
      files: { read: () => Promise.reject(new Error("no files")) },
      blobs: { put: () => Promise.reject(new Error("no blobs")) },
      members: { emails: () => Promise.resolve([]) },
    },
    // who calls: the owner by default; the agent (acting for the owner) when the request says so
    session: (h) => {
      if (h["authorization"] !== `Bearer ${token}`) return null;
      const asAgent = h["x-test-as"] === "agent";
      if (h["x-test-as"] === "member") return { space: CORE_SPACE, principal: { kind: "person", id: SANA }, device: "test-device" };
      return asAgent
        ? {
            space: CORE_SPACE,
            principal: { kind: "agent", id: AGENT },
            actingFor: h["x-test-for"] ?? OLIVIA,
            device: "test-device",
          }
        : { space: CORE_SPACE, principal: { kind: "person", id: OLIVIA }, device: "test-device" };
    },
    extra: { caps: [stepCap], routes: [stepRoute], handlers: { "mail.send": sendHandler, "example.step": stepHandler } },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, tick: 3_600_000 },
  });
  token = d.token;
  // the sending mailbox is a real row: before Allow the Gate reads again what the send points at
  d.db!.run(
    `INSERT OR IGNORE INTO mail_mailbox (id, kind, address, title, provider, privacy, state, paused, version, updated_at)
     VALUES (?, 'shared', 'hello@vyre.test', 'Hello', 'inbound_only', 'space', 'pending', 0, 1, ?)`,
    MAILBOX,
    Date.now(),
  );
  return d;
}
const call = (d: Daemon, p: string, body: unknown, as: "agent" | "person" = "person", forPerson?: string) =>
  fetch(`${d.url}${p}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${d.token}`,
      ...(as === "agent" ? { "x-test-as": "agent", ...(forPerson ? { "x-test-for": forPerson } : {}) } : {}),
    },
    body: JSON.stringify(body),
  });
const holds = (
  d: Daemon,
): { id: string; state: string; decision_id: string; payload_hash: string; cap_name: string; principal_id: string }[] =>
  d.db!.all(
    "SELECT id, state, decision_id, payload_hash, cap_name, principal_id FROM gate_holds ORDER BY created_at",
  ) as never;

/** The token tasks.act mints when a person approves: sealed claims bound to the task, the hold, the decision and the payload hash. */
/** The task the hold opened, from the 202 answer: the live tasks module mints real ids, so tests never assume one. */
const heldTask = async (r: Response): Promise<string> => ((await r.json()) as { data: { taskId: string } }).data.taskId;

function approvalFor(h: { id: string; decision_id: string; payload_hash: string }, task: string, by = OLIVIA): string {
  const sealed = createCtxSeal(KEY).seal(
    new TextEncoder().encode(
      JSON.stringify({
        v: 1,
        task,
        hold: h.id,
        decision: h.decision_id,
        hash: h.payload_hash,
        by,
        forPerson: null,
        device: null,
        exp: Date.now() + 600_000,
      }),
    ),
    "tasks.approval",
  );
  return `apv_${Buffer.from(JSON.stringify(sealed)).toString("base64url")}`;
}

test("daemon.gate: an agent's send is held once, and the provider is not reached", async () => {
  const net = resend();
  const d = await boot(seededDir(), net);
  try {
    const r = await call(d, "/v1/mail/send", SEND("idem-agent-1"), "agent");
    assert.equal(r.status, 202, JSON.stringify(await r.clone().json()));
    const body = (await r.json()) as { data: { status: string; taskId: string } };
    assert.equal(body.data.status, "held");
    assert.match(body.data.taskId, /^tsk_[0-9a-z]+$/, "the hold opened a real task");
    const h = holds(d);
    assert.equal(h.length, 1, "exactly one hold");
    assert.deepEqual([h[0]!.state, h[0]!.cap_name, h[0]!.principal_id], ["held", "mail.send", AGENT]);
    assert.equal(net.emails.length, 0, "nothing was sent");
  } finally {
    await d.stop();
  }
});

test("daemon.gate: once a person approves, the send goes out once and its provider call is not held again", async () => {
  const net = resend();
  const d = await boot(seededDir(), net);
  try {
    const first = await call(d, "/v1/mail/send", SEND("idem-agent-2"), "agent");
    assert.equal(first.status, 202);
    const task = await heldTask(first);
    const [hold] = holds(d);
    const released = await call(d, "/v1/gate/release", {
      holdId: hold!.id,
      taskId: task,
      approvalToken: approvalFor(hold!, task),
    });
    assert.equal(released.status, 200, JSON.stringify(await released.clone().json()));
    const { data } = (await released.json()) as { data: { result: { status: string; providerId: string } } };
    assert.deepEqual([data.result.status, data.result.providerId], ["sent", "re_1"]);
    assert.equal(net.emails.length, 1, "the provider got the email once");
    const after = holds(d);
    assert.equal(after.length, 1, "no second hold for the provider call");
    assert.equal(after[0]!.state, "approved");
  } finally {
    await d.stop();
  }
});

test("daemon.gate: a person's own send is not held", async () => {
  const net = resend();
  const d = await boot(seededDir(), net);
  try {
    const r = await call(d, "/v1/mail/send", SEND("idem-person-1"));
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
    assert.equal(((await r.json()) as { data: { status: string } }).data.status, "sent");
    assert.equal(net.emails.length, 1);
    assert.equal(holds(d).length, 0, "no hold, not even for the provider call");
  } finally {
    await d.stop();
  }
});

test("daemon.gate: an approval minted for another payload releases nothing", async () => {
  const net = resend();
  const d = await boot(seededDir(), net);
  try {
    const task = await heldTask(await call(d, "/v1/mail/send", SEND("idem-agent-3"), "agent"));
    const [hold] = holds(d);
    const wrong = approvalFor({ id: hold!.id, decision_id: hold!.decision_id, payload_hash: "0".repeat(64) }, task);
    const r = await call(d, "/v1/gate/release", { holdId: hold!.id, taskId: task, approvalToken: wrong });
    assert.notEqual(r.status, 200);
    assert.equal(net.emails.length, 0, "nothing was sent");
    assert.equal(holds(d)[0]!.state, "held");
  } finally {
    await d.stop();
  }
});

test("daemon.gate: an agent acting for a member, approved by that member, resumes as that agent for that member and never with more rights; the owner cannot open the card", async () => {
  const net = resend();
  const d = await boot(seededDir(), net);
  try {
    ranAs.length = 0;
    const first = await call(d, "/v1/mail/send", SEND("idem-agent-5"), "agent", SANA);
    assert.equal(first.status, 202, JSON.stringify(await first.clone().json()));
    const task = await heldTask(first);
    const [hold] = holds(d);
    assert.equal(
      (d.db!.all("SELECT acting_for FROM gate_holds WHERE id = ?", hold!.id)[0] as { acting_for: string }).acting_for,
      SANA,
      "the row keeps whom the agent acted for",
    );
    const post = (as: Record<string, string>, path: string, body: unknown) =>
      fetch(`${d.url}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${d.token}`, ...as },
        body: JSON.stringify(body),
      });
    const asSana = { "x-test-as": "member" };
    // the card is the member's own: the owner was not asked, so to them it is not there and their yes releases nothing
    assert.equal((await post({}, "/v1/tasks/get", { taskId: task })).status, 404, "the owner cannot open the card");
    const byOwner = await post({}, "/v1/gate/release", { holdId: hold!.id, taskId: task, approvalToken: approvalFor(hold!, task) });
    assert.notEqual(byOwner.status, 200, "the owner's yes releases nothing");
    assert.equal(net.emails.length, 0);
    assert.equal((await post(asSana, "/v1/tasks/get", { taskId: task })).status, 200, "the member can open it");
    const released = await post(asSana, "/v1/gate/release", {
      holdId: hold!.id,
      taskId: task,
      approvalToken: approvalFor(hold!, task, SANA),
    });
    assert.equal(released.status, 200, JSON.stringify(await released.clone().json()));
    assert.deepEqual(
      ranAs,
      [{ cap: "mail.send", principal: AGENT, actingFor: SANA, run: undefined, trusted: false }],
      "the resumed send ran as the asker: not as the approver, and not as Vyre itself",
    );
    assert.equal(net.emails.length, 1);
  } finally {
    await d.stop();
  }
});

test("daemon.gate: a hold whose stored caller was changed after it was parked does not resume", async () => {
  const net = resend();
  const d = await boot(seededDir(), net);
  try {
    const task = await heldTask(await call(d, "/v1/mail/send", SEND("idem-agent-6"), "agent", SANA));
    const [hold] = holds(d);
    d.db!.run("UPDATE gate_holds SET acting_for = ? WHERE id = ?", OLIVIA, hold!.id); // an attempt to make the agent act for the owner
    const r = await call(d, "/v1/gate/release", {
      holdId: hold!.id,
      taskId: task,
      approvalToken: approvalFor(hold!, task),
    });
    assert.notEqual(r.status, 200);
    assert.equal(net.emails.length, 0);
  } finally {
    await d.stop();
  }
});

test("daemon.gate: allowing an old request for something Vyre no longer does says so in plain words, does nothing, and it can be turned down", async () => {
  const net = resend();
  const d = await boot(seededDir(), net);
  try {
    const task = await heldTask(await call(d, "/v1/mail/send", SEND("idem-agent-gone"), "agent"));
    const [hold] = holds(d);
    // the request is from a version that still had it
    d.db!.run("UPDATE gate_holds SET cap_name = ? WHERE id = ?", "files.share_external", hold!.id);
    const r = await call(d, "/v1/gate/release", {
      holdId: hold!.id,
      taskId: task,
      approvalToken: approvalFor(hold!, task),
    });
    const { error } = (await r.json()) as { error: { code: string; message: string; details?: { reason?: string } } };
    assert.equal(r.status, 422, JSON.stringify(error));
    assert.equal(error.details?.reason, "gone");
    assert.match(error.message, /no longer makes links to files.*mail.*Say no/);
    assert.equal(net.emails.length, 0, "nothing was sent");
    assert.equal(holds(d)[0]!.state, "held");
    const no = await call(d, "/v1/gate/deny", { holdId: hold!.id, taskId: task, mode: "drop" });
    assert.equal(no.status, 200, JSON.stringify(await no.clone().json()));
    assert.notEqual(holds(d)[0]!.state, "held");
  } finally {
    await d.stop();
  }
});

test("daemon.gate: the Space owner can create a task on a fresh booted daemon with no grant beyond what a Space has", async () => {
  const d = await boot(seededDir(), resend());
  try {
    const r = await call(d, "/v1/tasks/create", {
      kind: "work",
      title: "Check the mailbox",
      assigned: { kind: "person", id: OLIVIA },
      idempotencyKey: "idem-task-1",
    });
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  } finally {
    await d.stop();
  }
});

test("daemon.gate: a task made with no record (the Approve task the Gate opens) is created in the Space", () => {
  const tasksCreate = (registry.capabilities as unknown as CapabilityDef[]).find((c) => c.name === "tasks.create")!;
  assert.deepEqual(resolveResource(tasksCreate, { kind: "approve" }, CORE_SPACE), {
    type: "task",
    id: null,
    parent: CORE_SPACE,
  });
  assert.deepEqual(resolveResource(tasksCreate, { recordId: "rec_a1b2c3" }, CORE_SPACE), {
    type: "task",
    id: null,
    parent: "rec_a1b2c3",
  });
});

// ---- the capability's `when`

const AGT = { principal: { kind: "agent" as const, id: AGENT } };
const PER = { principal: { kind: "person" as const, id: OLIVIA } };

test("daemon.gate when: the expression is read over the caller and the input, and an unreadable one counts as holding", () => {
  assert.equal(whenHolds(undefined, {}, AGT), true, "no when: always");
  assert.equal(whenHolds("actor.kind != 'person'", {}, AGT), true);
  assert.equal(whenHolds("actor.kind != 'person'", {}, PER), false);
  assert.equal(whenHolds("input.method != 'GET'", { method: "GET" }, AGT), false);
  assert.equal(whenHolds("input.method != 'GET'", { method: "POST" }, AGT), true);
  assert.equal(whenHolds("input.push == true", { push: false }, AGT), false);
  assert.equal(whenHolds("true", {}, PER), true);
  assert.equal(
    whenHolds("git.is_protected(input.branch)", { branch: "main" }, AGT),
    true,
    "an expression the evaluator cannot run asks",
  );
  assert.equal(whenHolds("((", {}, AGT), true, "a broken expression asks");
});

test("daemon.gate when: the Gate is asked only when the capability's when holds for this call", async () => {
  const asked: unknown[] = [];
  const hook = createGateHook({
    call: async (cap, input) => {
      asked.push([cap, input]);
      return { hold: true };
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
  });
  const cap = (gate: CapabilityDef["gate"]) => ({ name: "example.act", v: 1, gate }) as unknown as CapabilityDef;
  const seed = (p: typeof AGT | typeof PER) => ({ space: CORE_SPACE, ...p });
  assert.equal(
    await hook.applies(cap({ act: "delete", when: "input.method != 'GET'" }), { method: "GET" }, seed(AGT)),
    null,
    "when is false: not asked, not held",
  );
  assert.deepEqual(asked, []);
  assert.deepEqual(
    await hook.applies(cap({ act: "delete", when: "input.method != 'GET'" }), { method: "POST" }, seed(AGT)),
    { act: "delete" },
  );
  assert.equal(asked.length, 1);
  assert.deepEqual(
    await hook.applies(cap({ act: "send" }), {}, seed(AGT)),
    { act: "send" },
    "no when: the rule decides",
  );
  assert.equal(await hook.applies(cap({ act: "none" }), {}, seed(AGT)), null, "act none never asks");
  assert.equal(await hook.applies(cap(undefined), {}, seed(AGT)), null);
  const calm = createGateHook({
    call: async () => ({ hold: false }),
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
  });
  assert.equal(await calm.applies(cap({ act: "send" }), {}, seed(PER)), null, "the rule says no: not held");
});

// P-H_04 final run: each named test above shows its own ok line in the run on the last commit.

test("daemon.gate settings.agent_changes_held: an agent's change to the Space budget or the mail provider asks; a person's, or any other setting, does not", async () => {
  const hook = createGateHook({ evaluators: moduleWhens(new Map(), () => null, async () => ({})), call: async () => ({ hold: true }), unseal: () => new Uint8Array(), now: () => 0, hold: () => null });
  const cap = { name: "settings.set_space", v: 1, gate: { act: "authority", scope: "money", when: "settings.agent_changes_held(input)" } } as unknown as CapabilityDef;
  const seed = (p: typeof AGT | typeof PER) => ({ space: CORE_SPACE, ...p });
  assert.ok(await hook.applies(cap, { key: "engine.space_budget", value: 0 }, seed(AGT)), "an agent setting the budget to none asks");
  assert.ok(await hook.applies(cap, { key: "engine.space_budget", value: 10_000_000 }, seed(AGT)), "so does a huge figure");
  assert.ok(await hook.applies(cap, { key: "mail.provider", value: "resend" }, seed(AGT)));
  assert.ok(await hook.applies(cap, { key: "gate.work_without_asking", value: true }, seed(AGT)), "letting agents work without asking is a person's choice");
  assert.equal(await hook.applies(cap, { key: "engine.space_budget", value: 5 }, seed(PER)), null, "a person's own change does not");
  assert.equal(await hook.applies(cap, { key: "profile.timezone", value: "UTC" }, seed(AGT)), null, "another setting is as before");
});

test("daemon.gate: the profile's one-press switch gives a member no more than the Gate rules do", async () => {
  const d = await boot(seededDir(), resend());
  try {
    const asMember = (p: string, body: unknown) =>
      fetch(`${d.url}${p}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${d.token}`, "x-test-as": "member" },
        body: JSON.stringify(body),
      });
    const agentRule = () => d.db!.all("SELECT mode, approvers FROM gate_rules WHERE scope = 'agent' AND agent_id = ?", AGENT);
    assert.equal((await call(d, "/v1/gate/rules/set", { act: "post", scope: "space", mode: "allow" })).status, 200);
    const strict = { act: "post", scope: "agent", agentId: AGENT, mode: "hold", approvers: "owner" };
    assert.equal((await call(d, "/v1/gate/rules/set", strict)).status, 200);
    const written = agentRule();
    assert.equal((await asMember("/v1/gate/agent_lines/get", { agentId: AGENT })).status, 200, "the lists are on every agent page");
    assert.equal((await asMember("/v1/gate/agent_lines/get", { agentId: "agt_nothere" })).status, 404);
    assert.equal((await asMember("/v1/gate/rules/set", { act: "post", scope: "agent", agentId: AGENT, mode: "allow" })).status, 403);
    const pressed = await asMember("/v1/gate/agent_lines/set", { agentId: AGENT, act: "post", asks: false });
    assert.equal(pressed.ok, false, `the switch answered ${pressed.status}`);
    assert.deepEqual(agentRule(), written);
    // an admin still moves a plain rule of their own from the profile
    assert.equal((await call(d, "/v1/gate/agent_lines/set", { agentId: AGENT, act: "delete", asks: false })).status, 200);
  } finally {
    await d.stop();
  }
});

test("daemon.gate: a step's held mail goes out on the yes with the step's own mark, so a later try knows who has it", async () => {
  const net = resend();
  const d = await boot(seededDir(), net);
  marks.length = 0;
  try {
    const first = await call(d, "/v1/example/step", {});
    const said = JSON.stringify(await first.clone().json());
    const [hold] = holds(d);
    assert.ok(hold, `the step's mail waits for a yes: ${first.status} ${said}`);
    assert.deepEqual(marks, [], "nothing ran before the yes");
    const task = (d.db!.all("SELECT task_id FROM gate_holds WHERE id = ?", hold.id)[0] as { task_id: string }).task_id;
    const released = await call(d, "/v1/gate/release", { holdId: hold.id, taskId: task, approvalToken: approvalFor(hold, task) });
    assert.equal(released.status, 200, JSON.stringify(await released.clone().json()));
    assert.deepEqual(marks, ["run_a:mail"]);
    assert.equal(net.emails.length, 1);
  } finally {
    await d.stop();
  }
});
