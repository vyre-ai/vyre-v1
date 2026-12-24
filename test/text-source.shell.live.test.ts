// Kernel law 6, live: an agent that used a shell which can reach the internet has a marked chat, whatever the command said. Both shells: the engine's own and Vyre's terminal.
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boot, connect, newAgent, say, seededDir, standIn } from "./memory-live-kit.ts";

/** The stand-in model, which also reports the engine's own tool calls: "NATIVE Bash {...}". */
const natives: typeof standIn = async (...args) => {
  const s = await standIn(...args);
  return new Proxy(s, {
    get(t, k) {
      const own = (t as unknown as Record<PropertyKey, unknown>)[k as string];
      if (k !== "send") return typeof own === "function" ? own.bind(t) : own;
      return async function* (input: { trigger?: { body?: unknown } }) {
        let i = 0;
        for (const m of String(input.trigger?.body ?? "").matchAll(/NATIVE (\w+) (\{.*\})/g)) {
          const id = `nat_${++i}`;
          yield { type: "block", kind: "tool_call", payload: { id, name: m[1], input: JSON.parse(m[2] as string) as unknown } };
          yield { type: "block", kind: "tool_result", payload: { id, ok: true } };
        }
        yield* t.send(input as Parameters<typeof t.send>[0]);
      };
    },
  });
};

test("a chat that used a shell with internet is marked, built-in or ours, with no address in the command", { timeout: 150_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, natives, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const markOf = (threadId: string): string => {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
      if (!f.endsWith(".db")) continue;
      const db = new DatabaseSync(path.join(dir, f), { readOnly: true });
      try {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'gate_taint'").get())
          return (db.prepare("SELECT source FROM gate_taint WHERE thread_id = ?").get(threadId) as { source?: string } | undefined)?.source ?? "";
      } finally {
        db.close();
      }
    }
    return "";
  };
  await connect(d);
  const plain = await say(d, (await newAgent(d, "Plain")).id, "hello there", "shell-plain");
  assert.equal(markOf(plain.threadId), "", "an ordinary chat is not marked");
  const own = await say(d, (await newAgent(d, "Own")).id, `NATIVE Bash {"command":"echo hi"}`, "shell-own");
  assert.equal(markOf(own.threadId), "Bash");
  const ours = await say(d, (await newAgent(d, "Ours")).id, `TOOL terminal_run {"command":"echo hi"}`, "shell-ours");
  assert.match(markOf(ours.threadId), /terminal\.run/);
});
