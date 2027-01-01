import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("agent-steps counts steps, first failures, look-ups and cards, and prints no chat words", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-steps-"));
  try {
    const now = Date.now();
    const m = new DatabaseSync(join(dir, "modules.db"));
    m.exec(
      "CREATE TABLE chat_message (id TEXT, blocks TEXT, createdAt INTEGER, deleted_at INTEGER); CREATE TABLE gate_holds (cap_name TEXT, state TEXT, created_at INTEGER, principal_kind TEXT)",
    );
    const add = m.prepare("INSERT INTO chat_message VALUES (?, ?, ?, ?)");
    const step = (id: string, name: string, ok: boolean) => [
      { type: "tool_call", v: 1, data: { id, name } },
      { type: "tool_result", v: 1, data: { id, name, ok } },
    ];
    const one = [
      ...step("1", "mcp__vyre__tool_search", true),
      ...step("2", "chat_search", false),
      ...step("3", "chat_search", true),
    ];
    add.run("a", JSON.stringify([{ type: "text", text: "secret words" }, ...one]), now, null);
    // begins in one message, ends in the next
    add.run("c", JSON.stringify([step("7", "Grep", false)[0]]), now + 1, null);
    add.run("d", JSON.stringify([{ type: "tool_result", v: 1, data: { id: "7", ok: false } }]), now + 2, null);
    const list = [{ name: "Bash", ok: true, ended: true }, { name: "Read", ok: false, ended: true }, { name: "Bash" }];
    const folded = { type: "tool_steps", v: 1, data: { calls: 30, failed: 1, list } };
    add.run("b", JSON.stringify([folded, { type: "tool_call", v: 1, data: { id: "9", name: "Bash" } }]), now, now);
    add.run("old", JSON.stringify(step("1", "Bash", false)), now - 30 * 86_400_000, null);
    m.prepare("INSERT INTO gate_holds VALUES ('x.send', 'sent', ?, 'agent')").run(now);
    m.close();
    const script = fileURLToPath(new URL("./agent-steps.mjs", import.meta.url));
    const text = execFileSync(process.execPath, [script, dir, "7", "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    assert.ok(!text.includes("secret words"));
    const {
      turns,
      turnsWithFailure,
      turnsWithLookup,
      steps,
      worked,
      failed,
      noResult,
      folded: only,
      tools,
      cards,
    } = JSON.parse(text);
    assert.deepEqual(
      { turns, turnsWithFailure, turnsWithLookup, steps, worked, failed, noResult, only, cards },
      {
        turns: 4,
        turnsWithFailure: 3,
        turnsWithLookup: 1,
        steps: 6,
        worked: 3,
        failed: 3,
        noResult: 2,
        only: 27,
        cards: { "x.send": { sent: 1 } },
      },
    );
    assert.deepEqual(tools, {
      tool_search: { ran: 1, failed: 0, firstFailed: 0 },
      chat_search: { ran: 2, failed: 1, firstFailed: 1 },
      Bash: { ran: 1, failed: 0, firstFailed: 0 },
      Grep: { ran: 1, failed: 1, firstFailed: 1 },
      Read: { ran: 1, failed: 1, firstFailed: 1 },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
