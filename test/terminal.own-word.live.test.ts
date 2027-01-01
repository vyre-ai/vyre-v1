// Whose word runs a command on the person's own computer, on a booted daemon shaped like the desktop app's own: the person's message (test/terminal.agent-personal.live.test.ts) and, while they are away, a routine they
// set up themselves. Once somebody else changed that routine, its turn runs nothing there, and the agent is told why in words. The proof is the server's own (engine.turn.asked_by), not a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hostLog, standIn, waitFor } from "./memory-live-kit.ts";
import { call, ok, ownComputer } from "./support/own-computer.ts";

/** The stand-in carries out the TOOL line of a message; a routine's instruction comes as a notice. */
const reads: typeof standIn = async (...a) => {
  const s = await standIn(...a);
  const send = s.send.bind(s);
  return Object.assign(s, {
    send: (input: Parameters<typeof send>[0]) => {
      const line = /TOOL \w+ \{.*\}/.exec(String((input as { notice?: string }).notice ?? ""))?.[0];
      return send(
        line === undefined ? input : ({ ...input, trigger: { ...input.trigger, body: line } } as typeof input),
      );
    },
  });
};

test("a routine the person set up runs on their computer while they are away; changed by somebody else it runs nothing there", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-ownword-"));
  const { d, token } = await ownComputer(dir, reads);
  try {
    const agentId = (await ok(d, token, "agents.create", { name: "Night", role: "You tidy up." })).agent
      .agentId as string;
    await ok(d, token, "agents.set_chief", { agentId }); // only the person's own Assistant works on their computer
    const line = (word: string): string =>
      `TOOL terminal_run ${JSON.stringify({ command: `echo ${word}`, idempotencyKey: `own-${word}` })}`;
    const routineId = (
      await ok(d, token, "agents.routine.save", { agentId, title: "Tidy", cron: "0 2 * * *", prompt: line("first") })
    ).routine.routineId as string;
    const told = async (): Promise<string[]> => {
      await d.hooks?.pump?.();
      const chats = ((await call(d, token, "threads.list", { kind: ["chat"], limit: 50 })).data.threads ??
        []) as Array<{ threadId: string; title?: string }>;
      const chat = chats.find((t) => t.title === "Tidy");
      if (!chat) return [];
      const list = ((await call(d, token, "chat.messages.list", { threadId: chat.threadId })).data.messages ??
        []) as Array<{ body?: string }>;
      return list.map((m) => m.body ?? "").filter((b) => b.includes("TOOL RESULT"));
    };
    const runs = async (n: number): Promise<string> => {
      await ok(d, token, "agents.routine.run_now", { agentId, routineId });
      return waitFor(
        async () =>
          (await told()).length >= n ? (await told()).find((b) => n === 1 || !b.includes('"first"'))! : null,
        60_000,
        () => hostLog(d),
      );
    };
    const first = await runs(1);
    assert.match(first, /TOOL RESULT ok/, first);
    assert.match(first, /"output":"first"/, first);

    // the words change by a way that is not the person's own save
    const file = fs
      .readdirSync(dir, { recursive: true, encoding: "utf8" })
      .map((f) => path.join(dir, f))
      .filter((f) => f.endsWith(".db"))
      .find((f) => {
        const db = new DatabaseSync(f);
        try {
          return (
            db.prepare("UPDATE agents_routine SET prompt = ? WHERE id = ?").run(line("second"), routineId).changes === 1
          );
        } catch {
          return false;
        } finally {
          db.close();
        }
      });
    assert.ok(file, "the routine is on disk");
    const second = await runs(2);
    assert.match(second, /TOOL RESULT failed/, second);
    assert.match(second, /did not begin with something they wrote/, second);
    const open = (await ok(d, token, "terminal.list", { section: "personal" })).terminals as Array<{
      terminalId: string;
    }>;
    for (const t of open) await ok(d, token, "terminal.close", { terminalId: t.terminalId });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an answer the person presses under an agent's message runs on their computer like words they typed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-ownpress-"));
  const { d, token } = await ownComputer(dir);
  try {
    const agentId = (await ok(d, token, "agents.create", { name: "Ada", role: "You help Dana." })).agent
      .agentId as string;
    await ok(d, token, "agents.set_chief", { agentId }); // only the person's own Assistant works on their computer
    const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread
      .threadId as string;
    await ok(d, token, "threads.set_mode", { threadId, mode: "auto" });
    const body = `TOOL terminal_run ${JSON.stringify({ command: "echo pressed", idempotencyKey: "own-press" })}`;
    await ok(d, token, "chat.post", {
      threadId,
      body,
      mentions: [{ kind: "agent", id: agentId }],
      idempotencyKey: "pick_msg_offer_0",
    });
    const said = await waitFor(
      async () => {
        await d.hooks?.pump?.();
        const m = ((await call(d, token, "chat.messages.list", { threadId })).data.messages ?? []) as Array<{
          author?: { kind?: string };
          body?: string;
        }>;
        return m.find((x) => x.author?.kind === "agent" && /TOOL RESULT/.test(x.body ?? ""))?.body ?? null;
      },
      60_000,
      () => hostLog(d),
    );
    assert.match(said, /TOOL RESULT ok/, said);
    assert.match(said, /"output":"pressed"/, said);
    // the press is kept as a press and not as typed words: outward steps still see the difference
    const kept = (table: string): number =>
      fs
        .readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".db"))
        .reduce((n, f) => {
          const db = new DatabaseSync(path.join(dir, f), { readOnly: true });
          try {
            return n + (db.prepare(`SELECT count(*) AS n FROM ${table} WHERE thread_id = ?`).get(threadId) as { n: number }).n;
          } catch {
            return n;
          } finally {
            db.close();
          }
        }, 0);
    assert.deepEqual([kept("engine_pressed_message"), kept("engine_typed_message")], [1, 0]);
    const open = (await ok(d, token, "terminal.list", { section: "personal" })).terminals as Array<{
      terminalId: string;
    }>;
    for (const t of open) await ok(d, token, "terminal.close", { terminalId: t.terminalId });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
