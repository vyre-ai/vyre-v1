// The Vyre the iPhone tests talk to starts, has an agent the person made, and is the same Vyre after a second start.
// @reads test/iphone-kit-server.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

interface Ready {
  url: string;
  agentId: string;
  threadId: string;
}

async function start(dir: string): Promise<{ ready: Ready; tell(o: unknown): Promise<unknown>; stop(): Promise<void> }> {
  const p = spawn(process.execPath, [fileURLToPath(new URL("./iphone-kit-server.ts", import.meta.url)), dir, "0"], { stdio: ["pipe", "pipe", "inherit"] });
  const gone = new Promise<void>((done) => p.once("exit", () => done()));
  const lines = readline.createInterface({ input: p.stdout })[Symbol.asyncIterator]();
  // other lines of the server come between the answers
  const next = async (key: string): Promise<unknown> => {
    for (;;) {
      const { value, done } = await lines.next();
      if (done) throw new Error("the server stopped");
      if (!value.startsWith("{")) continue;
      const said = JSON.parse(value) as Record<string, unknown>;
      if (key in said) return said[key];
    }
  };
  const ready = (await next("ready")) as Ready;
  return {
    ready,
    tell: (o) => (p.stdin.write(`${JSON.stringify(o)}\n`), next("ok")),
    stop: () => (p.stdin.end(), gone),
  };
}

test("the iPhone test server starts with an agent, and a second start is the same Vyre", { timeout: 120_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-phone-kit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = await start(dir);
  const { agent } = (await first.tell({ do: "call", cap: "agents.get", input: { agentId: first.ready.agentId } })) as { agent: { role: string } };
  assert.equal(agent.role, "Chief of Staff");
  await first.stop();
  const again = await start(dir);
  assert.deepEqual([again.ready.agentId, again.ready.threadId], [first.ready.agentId, first.ready.threadId]);
  await again.stop();
});
