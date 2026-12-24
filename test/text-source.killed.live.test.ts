// Kernel law 6 on a real server: an agent reads outside words and makes a task, and the server is killed after the task is saved and before its label is. After the restart another agent that reads
// that task is marked, so its next send waits for a yes. A task a person made is read without any mark.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, call, connect, newAgent, say, seededDir, standIn, waitFor } from "./memory-live-kit.ts";

const HOLDER = fileURLToPath(new URL("./support/label-kill-hold.ts", import.meta.url));
const ROOT = fileURLToPath(new URL("..", import.meta.url));

function hold(dir: string): Promise<{ child: ChildProcess; d: Daemon; gone: Promise<string | null> }> {
  const child = spawn(process.execPath, ["--experimental-strip-types", HOLDER, "--data-dir", dir], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env,
  });
  const gone = new Promise<string | null>((r) => child.once("exit", (_code, signal) => r(signal)));
  return new Promise((resolve, reject) => {
    let out = "",
      err = "";
    const timer = setTimeout(
      () => (child.kill("SIGKILL"), reject(new Error(`the server did not start\n${err.slice(-2000)}`))),
      60_000,
    );
    child.stderr?.on("data", (c: Buffer) => (err += c.toString()));
    child.stdout?.on("data", (c: Buffer) => {
      out += c.toString();
      const [, url, token] = /listening (\S+) (\S+)\n/.exec(out) ?? [];
      if (!url) return;
      clearTimeout(timer);
      resolve({
        child,
        gone,
        d: { url, token, sink: { flush() {} }, paths: { logs: path.join(dir, "logs.db") } } as never,
      });
    });
    void gone.then(() => (clearTimeout(timer), reject(new Error(`the server ended\n${err.slice(-2000)}`))));
  });
}

test(
  "killed between an agent's words and their label: after the restart they still count as from outside",
  { timeout: 240_000 },
  async (t) => {
    const dir = seededDir();
    const ask = (sql: string, ...a: string[]): unknown[] => {
      for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
        if (!f.endsWith(".db")) continue;
        const db = new DatabaseSync(path.join(dir, f), { readOnly: true });
        try {
          if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'gate_text_open'").get())
            return db.prepare(sql).all(...a);
        } finally {
          db.close();
        }
      }
      throw new Error("no labels in this folder");
    };
    const marked = (thread: string): boolean => ask("SELECT 1 FROM gate_taint WHERE thread_id = ?", thread).length > 0;
    const { child, d, gone } = await hold(dir);
    let next: Daemon | undefined;
    t.after(async () => {
      child.kill("SIGKILL");
      await next?.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    await connect(d);
    const reader = await newAgent(d, "Reader"),
      other = await newAgent(d, "Other");
    const mine = await call(d, "tasks.create", {
      title: "Made by a person",
      assigned: { kind: "person", id: "usr_olivia" },
      idempotencyKey: "ls-own",
    });
    assert.equal(mine.status, 200, JSON.stringify(mine.data));

    const first = await say(d, reader.id, "TOOL inbox_unmatched {}", "ls-read");
    assert.match(first.reply, /^TOOL RESULT ok/);
    assert.equal(marked(first.threadId), true, "the chat read outside words");
    const msgs = (await call(d, "chat.messages.list", { threadId: first.threadId })).data.messages as Array<{
      messageId?: string;
      id?: string;
      body?: string;
      author?: { kind?: string };
    }>;
    const reply = msgs.find((m) => m.author?.kind === "agent" && m.body)!;
    assert.equal(
      ask("SELECT 1 FROM gate_text_source WHERE id = ?", String(reply.messageId ?? reply.id)).length,
      1,
      "its answer is labelled",
    );

    fs.writeFileSync(path.join(dir, "kill-at-label"), "");
    await call(d, "chat.post", {
      threadId: first.threadId,
      body: `TOOL tasks_create ${JSON.stringify({ title: "Made after outside words", assigned: { kind: "person", id: "usr_olivia" }, idempotencyKey: "ls-agent" })}`,
      mentions: [{ kind: "agent", id: reader.id }],
      idempotencyKey: "ls-make",
    }).catch((e: unknown) => assert.match(String(e), /fetch failed|ECONNRESET|ECONNREFUSED|socket|terminated/)); // the server may end before it answers
    const late = setTimeout(() => child.kill("SIGTERM"), 20_000);
    assert.equal(await gone, "SIGKILL", "the server was killed at the label");
    clearTimeout(late);
    fs.rmSync(path.join(dir, "kill-at-label"));
    // looked at before the restart: starting up reads the news again and may put the missing label back
    const labelled = (ask("SELECT id FROM gate_text_source") as Array<{ id: string }>).map((r) => r.id);

    const up = (next = await boot(dir, standIn, undefined, { now: () => Date.now() }));
    const made = await waitFor(async () => {
      const rows = (await call(up, "tasks.list", { scope: "all" })).data.tasks as
        | Array<{ id: string; title: string }>
        | undefined;
      return rows?.find((r) => r.title === "Made after outside words")?.id ?? null;
    }, 15_000);
    assert.equal(labelled.includes(made), false, "the stop came before the label");

    const clean = await say(
      up,
      other.id,
      `TOOL tasks_get ${JSON.stringify({ taskId: mine.data.task?.id ?? mine.data.taskId })}`,
      "ls-clean",
    );
    assert.match(clean.reply, /Made by a person/);
    assert.equal(marked(clean.threadId), false, "a person's own task marks nothing");
    // read from the list: the stop came before the task was registered, so it cannot be opened by its id
    const dirty = await say(up, other.id, `TOOL tasks_list ${JSON.stringify({ scope: "all" })}`, "ls-dirty");
    assert.match(dirty.reply, /Made after outside words/);
    assert.equal(marked(dirty.threadId), true, "the cut-off task counts as from outside");
  },
);
