// @nocache  (these tests start real processes and read fixture files that are not imports, so a pass is never reused from the cache)
// A persistent CLI session (Claude Code): the same process answers every turn, a dead process is replaced by one that resumes the engine's session, steering is written at once and read at the engine's next step, and is the next turn of the same send, and every way a turn can fail is an event with a code, never a hang. Real processes (agent/fixtures/golden-streams/fake-cli.mjs), no mocks of the driver.
import { missingProgram } from "../src/drivers/cli/errors.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { CLI_ADAPTERS, LaunchError, createCliDriver } from "../src/drivers/cli/index.ts";
import type { CliDriverDeps } from "../src/drivers/cli/index.ts";
import { createPool, poolOpenSession } from "../src/pool/index.ts";
import type { TurnContext } from "../src/turn-engine/context.ts";
import {
  alive,
  collect,
  driverDeps,
  kinds,
  message,
  newSpy,
  sleep,
  specOf,
  texts,
  turnOf,
  until,
} from "../fixtures/golden-streams/rig.ts";

const claude = (spy = newSpy(), over: Partial<CliDriverDeps> = {}) =>
  createCliDriver(CLI_ADAPTERS.claude_code, driverDeps(spy, over));

test("warm reuse: the process starts when the session opens, answers turn after turn, and is the same process each time", async () => {
  const spy = newSpy();
  const session = await claude(spy).open(specOf());
  const pid = session.pid;
  assert.ok(pid !== undefined && alive(pid));
  assert.equal(spy.launches.length, 1, "started at open, before the first message");
  assert.equal(session.warm, true);

  const one = await collect(session.send(turnOf("text")));
  assert.deepEqual(kinds(one), ["text", "text", "usage", "done"]);
  assert.deepEqual(texts(one), ["Hello", " from Claude."]);
  assert.deepEqual(
    one.find((e) => e.type === "usage"),
    {
      type: "usage",
      inputTokens: 112,
      outputTokens: 6,
      cacheReadTokens: 100,
      cacheWriteTokens: 0,
      costUsd: 0.0012,
      model: "claude-sonnet-5-5",
      contextTokens: 112,
    },
  );

  const two = await collect(session.send(turnOf("text")));
  assert.equal(two.at(-1)?.type, "done");
  assert.equal(session.pid, pid, "the same process answered the second turn");
  assert.deepEqual(session.stats(), { spawns: 1, resumes: 0, turns: 2 });
  assert.equal(spy.launches.length, 1);
  await session.close();
  await until(() => !alive(pid));
});

test("the user's words go to the process as one JSON message per turn; the engine's own session holds the rest", async () => {
  const spy = newSpy();
  const session = await claude(spy).open(specOf());
  await collect(session.send(turnOf("text")));
  await collect(session.send(turnOf("text", { history: [message("text", "m1")] })));
  assert.equal(spy.writes.length, 2);
  for (const w of spy.writes) assert.equal(JSON.parse(w).message.content[0].text, "text");
  await session.close();
});

test("the turn context goes in front of the first message once; a later turn is sent only what changed and what is volatile", async () => {
  const spy = newSpy();
  const session = await claude(spy).open(specOf());
  try {
    const context = (can: string, now: string): TurnContext => ({
      names: {},
      sections: [
        { id: "identity", stable: true, text: "You are Intake." },
        { id: "can", stable: true, text: can },
        { id: "now", stable: false, text: now },
      ],
    });
    await collect(session.send({ ...turnOf("text"), context: context("Tools: all.", "It is Monday.") }));
    await collect(session.send({ ...turnOf("text"), context: context("Tools: all.", "It is Tuesday.") }));
    await collect(session.send({ ...turnOf("text"), context: context("Tools: all. One routine.", "It is Tuesday.") }));
    const sent = spy.writes.map((w) => String(JSON.parse(w).message.content[0].text));
    assert.equal(
      sent[0],
      "<vyre-context>\nYou are Intake.\n\nWhat you can do here:\nTools: all.\n\nIt is Monday.\n</vyre-context>\n\ntext",
    );
    assert.equal(
      sent[1],
      "<vyre-context>\nIt is Tuesday.\n</vyre-context>\n\ntext",
      "the stable sections the engine already holds are not sent again",
    );
    assert.equal(
      sent[2],
      "<vyre-context>\nWhat you can do here:\nTools: all. One routine.\n\nIt is Tuesday.\n</vyre-context>\n\ntext",
      "a stable section that changed is sent again",
    );
  } finally {
    await session.close();
  }
});

test("a process that died between turns is replaced by one started with --resume <the engine's session id>", async () => {
  const spy = newSpy();
  const session = await claude(spy).open(specOf());
  await collect(session.send(turnOf("text")));
  const first = (await session.checkpoint()).sessionId;
  const pid = session.pid;
  assert.ok(pid !== undefined && first !== null);
  process.kill(pid, "SIGKILL");
  await until(() => !session.warm);

  const events = await collect(session.send(turnOf("text")));
  assert.equal(events.at(-1)?.type, "done");
  assert.notEqual(session.pid, pid);
  const argv = spy.launches[1] ?? [];
  assert.equal(argv[argv.indexOf("--resume") + 1], first);
  assert.deepEqual(session.stats(), { spawns: 2, resumes: 1, turns: 2 });
  await session.close();
});

test("steering: a message injected during a turn is written at once, and the turn ends at the engine's result for it: here the engine answers it as a turn of its own after the first, and the send stays open for that one result and ends once", async () => {
  const spy = newSpy();
  const session = await claude(spy).open(specOf());
  const turn = collect(session.send(turnOf("slow 300")));
  await until(() => spy.writes.length === 1);
  session.inject(message("text", "m2"));
  assert.equal(spy.writes.length, 2, "written to the engine at once, to be read at its next step");
  const events = await turn;
  assert.equal(JSON.parse(spy.writes[1] ?? "{}").message.content[0].text, "text");
  assert.deepEqual(texts(events), ["Hello", " from Claude.", "Hello", " from Claude."]);
  assert.equal(events.filter((e) => e.type === "done").length, 1);
  assert.equal(events.at(-1)?.type, "done");
  await session.close();
});

test("steering: a message the engine reads inside the running turn (it replays it before the result) is part of that turn: one result ends the send, and the session is not left waiting for a second", async () => {
  const spy = newSpy();
  const session = await claude(spy).open(specOf());
  const turn = collect(session.send(turnOf("fold 400")));
  await until(() => spy.writes.length === 1);
  session.inject(message("text", "m2"));
  const events = await turn;
  assert.equal(events.filter((e) => e.type === "done").length, 1);
  assert.deepEqual(
    texts(events),
    ["Hello", " from Claude."],
    "answered once: the second message was folded into the first turn",
  );
  const again = await collect(session.send(turnOf("text")));
  assert.equal(again.at(-1)?.type, "done", "the session is usable after a folded steer");
  await session.close();
});

test("a message from someone else injected into a turn names its author", async () => {
  const spy = newSpy();
  const session = await claude(spy).open(specOf());
  const turn = collect(session.send(turnOf("slow 300")));
  await until(() => spy.writes.length === 1);
  session.inject(message("text", "m2", { author: { kind: "person", id: "per_sam" } }));
  await turn;
  assert.equal(JSON.parse(spy.writes[1] ?? "{}").message.content[0].text, "per_sam: text");
  await session.close();
});

test("a model the engine will not run is engine.model_unavailable, its own line is not shown as an answer, and its command-line advice never reaches the chat", async () => {
  const spy = newSpy();
  const session = await claude(spy).open(specOf());
  const bad = await collect(session.send(turnOf("nomodel")));
  assert.deepEqual(
    bad.map((e) => e.type),
    ["error"],
    "no text event: the line is an error, not an answer",
  );
  const e = bad[0] as { code: string; message: string };
  assert.equal(e.code, "engine.model_unavailable");
  assert.doesNotMatch(e.message, /--model|Run /);
  assert.match(e.message, /selected model \(beam-free\)/);
  await session.close();
});

test("a sign-in that is gone is provider.auth_failed (the backup key's cue) and the session stays usable", async () => {
  const spy = newSpy();
  const session = await claude(spy).open(specOf());
  const bad = await collect(session.send(turnOf("authfail")));
  assert.deepEqual(bad, [
    { type: "error", code: "provider.auth_failed", message: "Invalid API key · Please run /login" },
  ]);
  const pid = session.pid;
  const ok = await collect(session.send(turnOf("text")));
  assert.equal(ok.at(-1)?.type, "done");
  assert.equal(session.pid, pid);
  await session.close();
});

test("a turn limit is engine.step_limit, with the tokens it used", async () => {
  const session = await claude().open(specOf());
  const events = await collect(session.send(turnOf("maxturns")));
  assert.deepEqual(events, [
    { type: "usage", inputTokens: 900, outputTokens: 120, model: "claude-sonnet-5-5" },
    { type: "error", code: "engine.step_limit", message: "error_max_turns" },
  ]);
  await session.close();
});

test("Vyre's tools not connecting ends the turn at once and stops the process", async () => {
  const session = await claude().open(specOf());
  const pid = session.pid;
  const events = await collect(session.send(turnOf("mcpfail")));
  assert.deepEqual(events, [
    { type: "error", code: "engine.mcp_failed", message: "Vyre's tools did not connect to the engine." },
  ]);
  assert.ok(pid !== undefined);
  await until(() => !alive(pid));
  assert.equal(session.warm, false);
  await session.close();
});

test("a folder's tool server that did not start is named once, and the turn goes on", async () => {
  const session = await claude().open(specOf());
  const said = async () => JSON.stringify(await collect(session.send(turnOf("folderdown"))));
  assert.match(await said(), /tool server \\"notes\\" did not start/);
  assert.doesNotMatch(await said(), /did not start/);
  await session.close();
});

test("a process that crashes mid-turn gives an error with what it said on stderr, never a hang", async () => {
  const session = await claude().open(specOf());
  const events = await collect(session.send(turnOf("die")));
  assert.deepEqual(events, [{ type: "error", code: "engine.cli_error", message: "boom: the engine crashed" }]);
  assert.equal(session.warm, false);
  await session.close();
});

test("a process that goes quiet is cut off after the idle time with engine.timeout", async () => {
  const spy = newSpy();
  const session = await claude(spy, { idleMs: 300 }).open(specOf());
  const pid = session.pid;
  const events = await collect(session.send(turnOf("hang")));
  assert.deepEqual(events, [{ type: "error", code: "engine.timeout", message: "The engine stopped answering." }]);
  assert.ok(pid !== undefined);
  await until(() => !alive(pid));
  await session.close();
});

test("a command that runs long and says nothing is not taken for a hang, and one that never ends is cut off later", async () => {
  const session = await claude(newSpy(), { idleMs: 200, toolIdleMs: 20_000 }).open(specOf());
  const events = await collect(session.send(turnOf("command 700")));
  assert.equal(events.at(-1)?.type, "done");
  await session.close();
  const stuck = await claude(newSpy(), { idleMs: 200, toolIdleMs: 500 }).open(specOf());
  const cut = await collect(stuck.send(turnOf("command 60000")));
  assert.deepEqual(cut.at(-1), { type: "error", code: "engine.timeout", message: "The engine stopped answering." });
  await stuck.close();
});

test("a process that never says anything is ended at the first-token deadline, before the idle limit, and logged", async () => {
  const spy = newSpy();
  const seen: Array<{ provider: string; waitedMs: number }> = [];
  const session = await claude(spy, { idleMs: 60_000, firstTokenMs: 250, onNoFirstToken: (e) => seen.push(e) }).open(
    specOf(),
  );
  const pid = session.pid;
  const events = await collect(session.send(turnOf("hang")));
  assert.deepEqual(events, [
    { type: "error", code: "engine.no_first_token", message: "Your AI didn't answer in time" },
  ]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.provider, "claude_code");
  assert.ok(pid !== undefined);
  await until(() => !alive(pid));
  await session.close();
});

test("a silent process hears the first-token line even when its timer fires before the clock says the deadline has passed (the clock held still)", async () => {
  // a busy runner fired the wait a millisecond before Date.now() reached the deadline, and the old check read the clock again and answered engine.timeout (CI fast-22 on int/rc25, 12 Nov)
  const spy = newSpy();
  const seen: Array<{ provider: string }> = [];
  const session = await claude(spy, { idleMs: 60_000, firstTokenMs: 250, onNoFirstToken: (e) => seen.push(e) }).open(
    specOf(),
  );
  const realNow = Date.now;
  const held = realNow();
  Date.now = () => held;
  let events: unknown[];
  try {
    events = await collect(session.send(turnOf("hang")));
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual(events, [
    { type: "error", code: "engine.no_first_token", message: "Your AI didn't answer in time" },
  ]);
  assert.equal(seen.length, 1);
  await session.close();
});

test("a second send while one is running is refused, a closed session says so, and close is safe twice", async () => {
  const session = await claude().open(specOf());
  const first = collect(session.send(turnOf("slow 200")));
  await sleep(50);
  const second = await collect(session.send(turnOf("text")));
  assert.deepEqual(second, [{ type: "error", code: "engine.busy", message: "This session is already answering." }]);
  assert.equal((await first).at(-1)?.type, "done");
  await session.close();
  await session.close();
  assert.deepEqual(await collect(session.send(turnOf("text"))), [
    { type: "error", code: "engine.closed", message: "This session is closed." },
  ]);
});

test("the MCP session is released when the session closes, and a program that is not installed is a driver error at open", async () => {
  const spy = newSpy();
  const closed: string[] = [];
  const driver = claude(spy, {
    mcpClose: (s) => {
      closed.push(s.threadId);
    },
  });
  const session = await driver.open(specOf({}, "thr_7"));
  await session.close();
  assert.deepEqual(closed, ["thr_7"]);

  const missing = createCliDriver(CLI_ADAPTERS.claude_code, {
    ...driverDeps(spy),
    launcher: {
      spawn: async () => {
        throw new LaunchError("engine.cli_missing", "claude is not installed here.");
      },
    },
  });
  await assert.rejects(missing.open(specOf()), (e: Error & { code?: string }) => e.code === "engine.cli_missing");
});

test("the pool keeps a CLI session warm for the next turn of its thread: acquire again is a hit on the same process", async () => {
  const spy = newSpy();
  const driver = claude(spy);
  const pool = createPool({ placement: "device", drivers: [driver] });
  const spec = specOf();
  const ps = {
    key: {
      driver: "claude_code",
      accountRef: "#Dana_Claude",
      model: "sonnet",
      sandboxId: "vyre-sbx-dana",
      mcpProfile: "default",
    },
    threadId: "thr_1",
    person: "per_dana",
    session: spec,
  };
  const open = poolOpenSession(pool, () => ps);

  const a = await open(spec);
  assert.equal(a.warm, false, "the first lease opened it");
  await collect(a.send(turnOf("text")));
  await a.close();

  const b = await open(spec);
  assert.equal(b.warm, true, "the second lease is the warm session");
  await collect(b.send(turnOf("text")));
  assert.equal(spy.launches.length, 1);
  await b.close();
  assert.equal(pool.status().sessions.find((s) => s.driver === "claude_code")?.hits, 1);

  // A cancelled session is not given back warm.
  const c = await open(spec);
  const turn = collect(c.send(turnOf("hang")));
  await until(() => spy.writes.length === 3);
  await sleep(100);
  await c.cancel();
  await turn;
  await c.close();
  assert.equal(pool.status().totalWarm, 0);
  await pool.close();
});

test("a hint opens the process ahead of the first message, so the first acquire finds it already running", async () => {
  const spy = newSpy();
  const pool = createPool({ placement: "device", drivers: [claude(spy)] });
  const spec = specOf();
  pool.hint({
    key: { driver: "claude_code", accountRef: "#Dana_Claude", model: "sonnet", sandboxId: "s", mcpProfile: "default" },
    threadId: "thr_1",
    person: "per_dana",
    session: spec,
  });
  await pool.settled();
  assert.equal(spy.launches.length, 1);
  const lease = await pool.acquire({
    key: { driver: "claude_code", accountRef: "#Dana_Claude", model: "sonnet", sandboxId: "s", mcpProfile: "default" },
    threadId: "thr_1",
    person: "per_dana",
    session: spec,
  });
  assert.equal(lease.warm, true);
  assert.equal(spy.launches.length, 1);
  await pool.release(lease);
  await pool.close();
});

test("a sandbox that cannot find the program is a missing engine, named, not a bare failure", () => {
  assert.equal(missingProgram("bwrap: execvp claude: No such file or directory"), "claude");
  assert.equal(missingProgram("bwrap: execvp /opt/vyre/bin/codex: No such file or directory"), "codex");
  assert.equal(missingProgram("sandbox-exec: execvp() of 'grok' failed: No such file or directory"), "grok");
  const bridge = "bridge: could not start /home/dana/my vyre/engines/claude/2.1.316/claude: spawn /home/dana/my vyre/engines/claude/2.1.316/claude ENOENT";
  assert.equal(missingProgram(bridge), "claude", "the network bridge starts the program on Linux, and says it this way");
  assert.equal(missingProgram(bridge.replace("ENOENT", "EACCES")), null, "a program that is there but may not run is not missing");
  assert.equal(missingProgram("Something went wrong inside the engine"), null);
});

test("a checked send says finishing once when the engine is done, and a message given there is answered in the same send", async () => {
  const spy = newSpy();
  const session = await claude(spy).open(specOf());
  const seen: string[] = [];
  for await (const e of session.send({ ...turnOf("text"), checked: true })) {
    seen.push(e.type);
    if (e.type === "finishing") session.inject(message("text", "check:t", { author: { kind: "agent", id: "Vyre" } }));
  }
  assert.deepEqual(seen.filter((k) => k !== "usage"), ["text", "text", "finishing", "text", "done"]);
  assert.equal(JSON.parse(spy.writes[1] ?? "{}").message.content[0].text, "Vyre: text", "it is named, so it is not taken for the person");
  const after = await collect(session.send(turnOf("text")));
  assert.deepEqual(kinds(after), ["text", "text", "usage", "done"], "a send that did not ask never hears it");
  await session.close();
});
