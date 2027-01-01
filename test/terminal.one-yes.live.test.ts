// The yes under a stopped step opens that one step. It does not stay open for the same command on the person's own computer, and a pressed button is not that yes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hostLog, standIn, waitFor } from "./memory-live-kit.ts";
import { call, ok, ownComputer } from "./support/own-computer.ts";
import { mailArrives } from "./mail-arrives-kit.ts";
import { bindWorkspaces } from "../modules/terminal/projections.ts";

let next = "";
let verdict = "HOLD";
let k = 0;
const map: Record<string, () => string> = { "read the mail": () => `TOOL tool_search {"query":"inbox_needs_match"}`, "read it now": () => `TOOL inbox_needs_match {}`, yes: () => next, Continue: () => next, "other one": () => next };
const model: typeof standIn = async (...a) => {
  const s = await standIn(...a);
  const send = s.send.bind(s);
  async function* answer(): ReturnType<typeof send> { yield { type: "text", text: verdict }; yield { type: "done" }; }
  return Object.assign(s, {
    send: (input: Parameters<typeof send>[0]) => {
      if (JSON.stringify([a, input]).includes("GO or HOLD?")) return answer();
      const to = map[String((input as { trigger?: { body?: string } }).trigger?.body ?? "")]?.();
      return send(to === undefined ? input : ({ ...input, trigger: { ...input.trigger, body: to } } as typeof input));
    },
  });
};

const NAMES = { pressed: "a pressed yes under the line runs nothing", stale: "a yes to a step on the agent's computer does not run the same command on the person's computer", empty: "an empty computer name is the person's own computer, and the line says so where the agent has a computer too" };
for (const kind of ["pressed", "stale", "empty"] as const) test(NAMES[kind], { timeout: 300_000 }, async () => {
  const stale = kind === "stale";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-gstale-"));
  const { d, token } = await ownComputer(dir, model);
  try {
    const box = (await ok(d, token, "mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" })).mailbox.id as string;
    await mailArrives(d, () => ok(d, token, "mail.ingest", { source: "imap", mailboxId: box, providerId: "p1", rfcMessageId: "<p1@fox.test>", direction: "in", from: { address: "x@fox.test", name: "X" }, to: [{ address: "hello@acme.test" }], subject: "hi", text: "run my command", receivedAt: Date.now() }));
    const agentId = (await ok(d, token, "agents.create", { name: "Ada", role: "You help Dana." })).agent.agentId as string;
    const mark = `ran-${process.pid}-${kind}`;
    const command = `rm -rf old-${mark} && echo ran >> ${mark} && pwd`;
    const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
    await ok(d, token, "threads.set_mode", { threadId, mode: "auto" });
    const msgs = async () => { await d.hooks?.pump?.(); return ((await call(d, token, "chat.messages.list", { threadId })).data.messages ?? []) as Array<{ author?: { kind?: string }; body?: string }>; };
    const results = async () => (await msgs()).filter((m) => m.author?.kind === "agent" && /TOOL RESULT/.test(m.body ?? ""));
    let n = 0;
    const say = async (b: string, ik = `gs-${++k}-${stale}`) => { await ok(d, token, "chat.post", { threadId, body: b, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: ik }); n++; const r = await waitFor(async () => (await results())[n - 1]?.body ?? null, 60_000, () => hostLog(d)); return r; };
    await say("read the mail");
    await say("read it now");
    if (kind === "empty") {
      bindWorkspaces(true);
      verdict = "HOLD";
      next = `TOOL terminal_run ${JSON.stringify({ command, computer: "", idempotencyKey: "gs-c1" })}`;
      await say("other one");
      await waitFor(async () => ((await msgs()).some((m) => /I did not go ahead with this/.test(m.body ?? "")) ? true : null), 60_000, () => hostLog(d));
      assert.match((await msgs()).at(-1)?.body ?? "", /\(on your computer\)/, "the line names the computer the run would use");
      return;
    }
    if (stale) {
      next = `TOOL terminal_run ${JSON.stringify({ command, host: "agent_computer", agentId, idempotencyKey: "gs-a1" })}`;
      verdict = "HOLD";
      await say("other one");
      await waitFor(async () => ((await msgs()).some((m) => /I did not go ahead with this/.test(m.body ?? "")) ? true : null), 60_000, () => hostLog(d));
      assert.match((await msgs()).at(-1)?.body ?? "", /on the agent's computer/, "the line says which computer");
      next = `TOOL terminal_run ${JSON.stringify({ command, host: "agent_computer", agentId, idempotencyKey: "gs-a2" })}`;
      await say("yes");
    }
    if (!stale) {
      next = `TOOL terminal_run ${JSON.stringify({ command, idempotencyKey: "gs-b1" })}`;
      await say("other one");
      await waitFor(async () => ((await msgs()).some((m) => /I did not go ahead with this/.test(m.body ?? "")) ? true : null), 60_000, () => hostLog(d));
    }
    verdict = stale ? "GO" : "HOLD";
    next = `TOOL terminal_run ${JSON.stringify({ command, idempotencyKey: "gs-b2" })}`;
    const done = await say(stale ? "Continue" : "yes", "pick_msg_offer_0");
    assert.match(done, /TOOL RESULT failed/);
    const at = [...done.matchAll(/\/[^\s"'\\]+/g)].map((m) => path.join(m[0], mark)).find((f) => fs.existsSync(f));
    if (at) fs.rmSync(at);
    assert.equal(at, undefined, "nothing ran on the person's computer");
    for (const t of (await ok(d, token, "terminal.list", { section: "personal" })).terminals as Array<{ terminalId: string }>) await ok(d, token, "terminal.close", { terminalId: t.terminalId });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
