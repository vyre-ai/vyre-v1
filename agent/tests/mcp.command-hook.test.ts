// An engine's own command line (Claude Code's Bash) asks before it breaks something, by the same list as the terminal tool: vyre/hook asks terminal.command.check before each command, and what that holds does not run.
import { hooksHolder } from "../src/tools/hooks.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createMcpServer } from "../src/mcp/server.ts";
import type { Invoke } from "../../host/src/invoke.ts";
import { HostError } from "../../host/src/routes/errors.ts";
import { WAITS_FOR_YES } from "../../lib/asked-elsewhere.ts";
import { GO_ON } from "../../lib/work-rule.ts";
import { loadGenerated } from "../src/tools/harness.ts";
import { TOKEN, driverCaller } from "../fixtures/golden-streams/rig.ts";

type Answer = Awaited<ReturnType<Invoke>>;
interface Asked {
  cap: string;
  input: unknown;
  thread: unknown;
  principal: string;
  actingFor: unknown;
}

async function rig(answer: (cap: string, input: unknown) => Answer | Promise<Answer>) {
  const g = loadGenerated();
  const asked: Asked[] = [];
  const cards: Array<{ outcome: string; cap?: string; taskId?: string; title?: string }> = [];
  const server = createMcpServer({
    catalog: g.catalog,
    defaults: g.defaults,
    invoke: async (cap, input, seed) => {
      asked.push({ cap, input, thread: seed.thread, principal: seed.principal.id, actingFor: seed.actingFor });
      return answer(cap, input);
    },
    open: async (token) => (token === TOKEN ? driverCaller({ threadId: "thr_1" }) : null),
    onCall: (_c, _tool, outcome, of) => {
      const f = (of ?? {}) as { cap?: string; taskId?: string; card?: { title?: string } };
      cards.push({ outcome, ...(f.cap ? { cap: f.cap } : {}), ...(f.taskId ? { taskId: f.taskId } : {}), ...(f.card?.title ? { title: f.card.title } : {}) });
    },
  });
  const http = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
      void server.handle({ method: "POST", headers, body: Buffer.concat(chunks).toString("utf8") }).then((r) => res.writeHead(r.status, r.headers).end(r.body));
    });
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
  const hook = async (tool: string, input: unknown, event = "PreToolUse", noInput = false): Promise<{ block: string | null; command?: string | null }> => {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "vyre/hook", params: { event, ...(noInput ? { noInput } : {}), payload: { hook_event_name: event, tool_name: tool, tool_input: input, cwd: "/work/site" } } }),
    });
    return ((await r.json()) as { result: { block: string | null; command?: string | null } }).result;
  };
  return {
    asked,
    cards,
    hook,
    checks: () => asked.filter((a) => a.cap === "terminal.command.check"),
    close: () => new Promise<void>((r) => (http.closeAllConnections(), http.close(() => r()))),
  };
}
const free: Answer = { status: "ok", output: { ok: true }, traceId: "t" } as Answer;

test("a command of the engine's own shell is checked first, as this agent for this person in this chat, with the folder it runs in", async () => {
  const r = await rig(() => free);
  try {
    assert.equal((await r.hook("Bash", { command: "git status" })).block, null);
    assert.deepEqual(r.checks().map((a) => ({ input: a.input, thread: a.thread })), [{ input: { command: "git status", folder: "/work/site" }, thread: "thr_1" }]);
    const c = driverCaller();
    assert.equal(r.checks()[0]!.principal, c.principal.id);
    assert.equal(r.checks()[0]!.actingFor, c.actingFor);
  } finally {
    await r.close();
  }
});

test("a held command does not run: the agent is told it waits and to run it again, and the chat gets the card", async () => {
  const r = await rig((cap) => (cap === "terminal.command.check" ? ({ status: "held", taskId: "task_9", traceId: "t" } as Answer) : free));
  try {
    const out = await r.hook("Bash", { command: "docker compose down -v" });
    assert.ok(out.block?.startsWith(WAITS_FOR_YES), String(out.block));
    assert.match(out.block ?? "", /run the same command again/);
    assert.equal(out.block?.includes(GO_ON), false, "a command that waits for a yes is not a no");
    assert.equal(r.cards.length, 1);
    assert.equal(r.cards[0]!.outcome, "held");
    assert.equal(r.cards[0]!.taskId, "task_9");
    assert.equal(r.cards[0]!.cap, "terminal.command.allow");
  } finally {
    await r.close();
  }
});

test("a held call that arrives as an error (the question was made one step further in) is the same: it waits, with its card", async () => {
  const r = await rig((cap) => {
    if (cap !== "terminal.command.check") return free;
    throw new HostError({ code: "permission.needs_approval", message: "x", traceId: "t", details: { cap: "terminal.command.allow", taskId: "task_7" } } as never);
  });
  try {
    assert.ok((await r.hook("Bash", { command: "git push" })).block?.startsWith(WAITS_FOR_YES));
    assert.equal(r.cards[0]?.taskId, "task_7");
  } finally {
    await r.close();
  }
});

test("a refusal stops the command with its reason, and a check that cannot answer stops it too", async () => {
  let how: "refuse" | "break" = "refuse";
  const r = await rig((cap) => {
    if (cap !== "terminal.command.check") return free;
    if (how === "break") throw new Error("the database is closed");
    throw new HostError({ code: "permission.role_lacks_permission", message: "A rule of yours never allows it.", traceId: "t" } as never);
  });
  try {
    assert.equal((await r.hook("Bash", { command: "npm publish" })).block, `A rule of yours never allows it. ${GO_ON}`);
    how = "break";
    const out = await r.hook("Bash", { command: "ls" });
    assert.ok(out.block, "nothing runs unchecked");
    assert.doesNotMatch(out.block ?? "", /database is closed/);
  } finally {
    await r.close();
  }
});

test("every tool that is handed a command is checked, whatever it is called; one whose command cannot be read is stopped; others are not asked", async () => {
  const r = await rig(() => free);
  try {
    await r.hook("Monitor", { command: "tail -f x" });
    await r.hook("run_terminal_cmd", { command: "ls" });
    await r.hook("exec_command", { cmd: "ls -la" });
    await r.hook("shell", { command: ["bash", "-lc", "rm -rf 'my files'"] });
    assert.deepEqual(r.checks().map((a) => (a.input as { command: string }).command), ["tail -f x", "ls", "ls -la", `'bash' '-lc' 'rm -rf '\\''my files'\\'''`]);
    assert.ok((await r.hook("Bash", { command: { a: 1 } })).block);
    assert.ok((await r.hook("Bash", {})).block, "a shell call that names no command is not let through unread");
    const n = r.checks().length;
    await r.hook("Read", { file_path: "/work/a" });
    await r.hook("mcp__vyre__terminal_run", { command: "git push" });
    await r.hook("Bash", { command: "git push" }, "PostToolUse");
    assert.equal(r.checks().length, n);
  } finally {
    await r.close();
  }
});

test("Codex can type into a running command unseen, so each command that may run comes back with its input closed; what was checked is what the agent wrote", async () => {
  const r = await rig(() => free);
  try {
    assert.equal((await r.hook("Bash", { command: "bash" }, "PreToolUse", true)).command, "exec </dev/null\nbash");
    assert.equal((r.checks()[0]!.input as { command: string }).command, "bash");
    assert.equal((await r.hook("mcp__vyre__terminal_run", { command: "ls" }, "PreToolUse", true)).command, null);
    assert.equal((await r.hook("view_image", { path: "a.png" }, "PreToolUse", true)).command, null);
    assert.equal("command" in (await r.hook("Bash", { command: "bash" })), false, "an engine without typed input keeps its command as it is");
  } finally {
    await r.close();
  }
});

test("a command that gets at the typed input another way is stopped, and nobody is asked about it", async () => {
  const r = await rig(() => free);
  try {
    for (const command of ["bash </dev/tty", "bash <&1", "bash 0<& 2", "sh </dev/stdout", "sh < /dev/fd/2", "cat /proc/self/fd/1 | sh", "sh </dev/pts/3"])
      assert.match((await r.hook("Bash", { command }, "PreToolUse", true)).block ?? "", /whole command/, command);
    assert.equal(r.checks().length, 0);
    for (const command of ["ls /dev/ttyUSB0", "make 2>&1 | tail", "psql <dump.sql", "echo hi >/dev/stderr"])
      assert.equal((await r.hook("Bash", { command }, "PreToolUse", true)).block, null, command);
  } finally {
    await r.close();
  }
});

test("a patch is no command line: Codex hands it over as one, and nobody is asked about its text", async () => {
  const r = await rig(() => free);
  try {
    const a = await r.hook("apply_patch", { command: "*** Begin Patch\n+git push --force\n*** End Patch" }, "PreToolUse", true);
    assert.deepEqual([a.block, a.command, r.checks().length], [null, null, 0]);
  } finally {
    await r.close();
  }
});

test("after a Codex command, a person's own hooks see it as the agent wrote it", async () => {
  const seen: unknown[] = [];
  const was = hooksHolder.port;
  hooksHolder.port = { ...(was ?? {}), fire: async (f: { input?: unknown }) => (seen.push(f.input), { notes: [] }) } as unknown as NonNullable<typeof was>;
  const r = await rig(() => free);
  try {
    await r.hook("Bash", { command: "exec </dev/null\ngit status" }, "PostToolUse");
    assert.deepEqual(seen, [{ command: "git status" }]);
  } finally {
    hooksHolder.port = was;
    await r.close();
  }
});
