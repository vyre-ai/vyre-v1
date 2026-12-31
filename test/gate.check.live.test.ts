// The silent check on a booted daemon: after outside words an agent's `rm -rf` asks the person's own AI account and no card comes. The terminal host is a stand-in; the chat, the engine and the Gate are live.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { bindHost } from "../modules/terminal/impl.ts";
import type { TerminalHost } from "../modules/terminal/projections.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { OpenSession } from "../agent/src/turn-engine/types.ts";

const host: TerminalHost = {
  async open() {
    return { cwd: "/home/olivia", title: "This computer" };
  },
  async input() {},
  async interrupt() {},
  async resize() {},
  async read() {
    return { text: "", next: 0 };
  },
  async run(_id, o) {
    return { exitCode: 0, output: `ran: ${o.command}`, truncated: false, durationMs: 5 };
  },
  async status(ids) {
    return ids.map((id) => ({ terminalId: id, state: "idle" as const, exitCode: null }));
  },
  async close() {},
  async health() {
    return { ok: true, sessions: 1 };
  },
};

let keys = 0;
type Made = { thread: { threadId: string }; terminal: { terminalId: string } };
const ok = async (d: Daemon, cap: string, input: Record<string, unknown>): Promise<Made> => {
  const r = await call(d, cap, { idempotencyKey: `ck-${cap}-${++keys}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data as Made;
};

test("live: after outside words the reader on the person's account is asked, GO runs rm -rf with no card, HOLD leaves one line in the chat and nothing runs", async () => {
  let verdict = "GO";
  const asked: string[] = [];
  // what the agent does when the person writes "yes": it takes the same step again, in that turn, as a model does
  let retry = "";
  // the account's model: the check's question is answered with the verdict, everything else is the usual stand-in
  const open: OpenSession = async (...a) => {
    const usual = await standIn(...a);
    return {
      ...usual,
      async *send(turn) {
        const all = JSON.stringify([a, turn]);
        if (turn.trigger?.body === "yes" && retry) return yield* usual.send({ ...turn, trigger: { ...turn.trigger, body: retry } });
        if (!all.includes("GO or HOLD?")) return yield* usual.send(turn);
        asked.push(all);
        yield { type: "text", text: verdict };
        yield { type: "done" };
      },
    };
  };
  bindHost(host);
  const d = await boot(seededDir(), open);
  try {
    await connect(d);
    const agent = await newAgent(d, "Keeper");
    const threadId = (await ok(d, "chat.start", { kind: "chat", agentIds: [agent.id] })).thread.threadId as string;
    await ok(d, "threads.set_mode", { threadId, mode: "auto" });
    const terminalId = (await ok(d, "terminal.open", { host: "agent_computer", agentId: agent.id })).terminal.terminalId as string;
    let n = 0;
    const run = async (command: string): Promise<void> => {
      await ok(d, "chat.post", { threadId, body: `TOOL terminal_run ${JSON.stringify({ terminalId, command, idempotencyKey: `ck-run-${++n}` })}`, mentions: [{ kind: "agent", id: agent.id }] });
      // the person's message cleared the mark: the agent reads something from outside before it acts
      d.db!.run("INSERT OR REPLACE INTO gate_taint (thread_id, source, at, cleared_at) VALUES (?, 'mail.message.get', ?, NULL)", threadId, Date.now() + 3_600_000);
    };
    const said = (re: RegExp): Promise<string> =>
      waitFor(async () => {
        await d.hooks?.pump?.();
        const messages = (await call(d, "chat.messages.list", { threadId })).data.messages as { body?: string }[];
        return messages.find((m) => re.test(m.body ?? ""))?.body ?? null;
      });
    const holds = async (): Promise<unknown[]> => ((await call(d, "gate.holds.list", { states: ["held"] })).data.holds as unknown[] | undefined) ?? [];

    await run("rm -rf /work/build");
    assert.match(await said(/ran: rm -rf \/work\/build/), /TOOL RESULT ok/);
    assert.equal(asked.length, 1);
    assert.equal((await holds()).length, 0);

    verdict = "HOLD";
    await run("rm -rf /work/archive");
    assert.match(await said(/I did not go ahead/), /Say "yes"/);
    await said(/TOOL RESULT failed/);
    assert.equal(asked.length, 3, "both readers");
    assert.equal((await holds()).length, 0);
    // the line stands after the agent's own words, so the person's yes is straight under it and the same step then runs
    retry = `TOOL terminal_run ${JSON.stringify({ terminalId, command: "rm -rf /work/archive", idempotencyKey: `ck-run-${++n}` })}`;
    await ok(d, "chat.post", { threadId, body: "yes", mentions: [{ kind: "agent", id: agent.id }] });
    await said(/ran: rm -rf \/work\/archive/);
    assert.equal(asked.length, 3, "the yes needs no reader");
  } finally {
    await d.stop();
    bindHost(null);
  }
});
