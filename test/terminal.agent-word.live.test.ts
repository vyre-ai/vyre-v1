// What an agent asks another agent for is the word of whoever began that work, on a booted daemon shaped like the desktop app's own. The person asked the first one: the second one works on their computer. Nobody they know
// began it: it runs nothing there, and an open tab is no way in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hostLog, waitFor } from "./memory-live-kit.ts";
import { call, goesOn, ok, ownComputer, rewrite } from "./support/own-computer.ts";

test("an agent that another agent asks works on the person's computer when the person began it, and runs nothing there when they did not, in a new tab or in one that is open", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-ownword-"));
  const { d, token } = await ownComputer(dir, goesOn());
  const mark = path.join(dir, "got-in");
  try {
    const make = async (name: string): Promise<string> =>
      (await ok(d, token, "agents.create", { name, role: "You help." })).agent.agentId as string;
    const [ada, bo] = [await make("Ada"), await make("Bo")];
    // only the person's own Assistants work on their computer
    for (const agentId of [ada, bo]) await ok(d, token, "agents.set_chief", { agentId });
    const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [ada, bo] })).thread
      .threadId as string;
    await ok(d, token, "threads.set_mode", { threadId, mode: "auto" });
    const results = async (by: string): Promise<string[]> => {
      await d.hooks?.pump?.();
      const list = ((await call(d, token, "chat.messages.list", { threadId })).data.messages ?? []) as Array<{
        author?: { id?: string };
        body?: string;
      }>;
      return list.filter((m) => m.author?.id === by && /TOOL RESULT/.test(m.body ?? "")).map((m) => m.body!);
    };
    const tell = async (order: string, who: string): Promise<string> => {
      const n = (await results(who)).length;
      await ok(d, token, "chat.post", { threadId, body: order, mentions: [{ kind: "agent", id: ada }] });
      return waitFor(
        async () => (await results(who))[n] ?? null,
        60_000,
        () => hostLog(d),
      );
    };
    const tool = (cap: string, input: Record<string, unknown>): string => `TOOL ${cap} ${JSON.stringify(input)}`;
    // the person's own word first: it runs, and Ada's tab stays open
    const own = await tell(tool("terminal_run", { command: "echo mine", idempotencyKey: "own" }), ada);
    assert.match(own, /TOOL RESULT ok/, own);
    const terminalId = (JSON.parse(own.replace(/^[\s\S]*?TOOL RESULT ok /, "")) as { data: { terminalId: string } })
      .data.terminalId;
    const pass = (command: string, key: string, tab?: string): string =>
      tool("chat_post", {
        threadId,
        body: tool("terminal_run", { command, ...(tab ? { terminalId: tab } : {}), idempotencyKey: key }),
        mentions: [{ kind: "agent", id: bo }],
        // named like a pressed answer: that name is the button's, and only a person's own post is read for it
        idempotencyKey: `pick_${key}`,
      });
    const passed = await tell(pass("echo for-them", "for-them"), bo);
    assert.match(passed, /TOOL RESULT ok/, passed);
    const { routineId } = (await ok(d, token, "agents.routine.save", { agentId: ada, title: "Mail", cron: "0 2 * * *", prompt: "Look at the mail." })).routine as { routineId: string };
    for (const theirs of [pass(`touch ${mark}`, "in-1"), pass(`touch ${mark}`, "in-2", terminalId)]) {
      // the person writes in between, or the chat's limit on hand-offs from agent to agent would stop the second one
      await tell(tool("terminal_run", { command: "echo mine", idempotencyKey: `own-${theirs.length}` }), ada);
      const n = (await results(bo)).length;
      assert.ok(rewrite(dir, routineId, theirs), "the routine is on disk");
      await ok(d, token, "agents.routine.run_now", { agentId: ada, routineId });
      const said = await waitFor(async () => (await results(bo))[n] ?? null, 60_000, () => hostLog(d));
      assert.match(said, /TOOL RESULT failed/, said);
      assert.match(said, /did not begin with something they wrote/, said);
    }
    assert.equal(fs.existsSync(mark), false, "nothing ran");
    for (const t of (await ok(d, token, "terminal.list", { section: "personal" })).terminals as Array<{ terminalId: string }>) await ok(d, token, "terminal.close", { terminalId: t.terminalId });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
