// What an agent types into an open terminal is judged like a command it runs (typed.ts). The words go through terminal.input, the way an agent's do.
import { MAX_COMMAND_CHARS } from "../risk.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { commandAllow } from "../command-allow.ts";
import { bindHost } from "../projections.ts";
import { forgetTyped } from "../typed.ts";
import { codeOf, fakeHost, harness, reset } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Record<string, unknown>) => Promise<unknown>>;
const AGENT = { kind: "agent" as const, id: "agt_intake" };
let n = 0;

/** A terminal of the agent's, the words that reached it, and what a person was asked about. */
async function world() {
  reset();
  forgetTyped();
  const hn = harness();
  const fake = fakeHost({});
  bindHost({ ...fake.host, folder: async () => folder });
  const asked: string[] = [];
  const folders: Array<string | undefined> = [];
  let folder: string | undefined;
  let last: { command: string; folder?: string } | undefined;
  let yes = false;
  const base = hn.as(AGENT, "usr_dana");
  const ctx: Harness["ctx"] = {
    ...base,
    call: async (cap: string, input: Record<string, unknown>) => {
      if (cap !== "terminal.command.allow") return base.call === undefined ? { agent: { ownerId: "usr_dana", kind: "agent" } } : base.call(cap, input);
      const named = input as { command: string; folder?: string };
      asked.push(named.command);
      folders.push(named.folder);
      last = named;
      if (!yes) throw Object.assign(new Error("held"), { error: { code: "permission.needs_approval", message: "held" } });
      return commandAllow({ ...ctx, approvedBy: "usr_dana" } as Harness["ctx"], named);
    },
  };
  const { terminal } = (await h["terminal.open"]!(ctx, { host: "agent_computer", agentId: AGENT.id, idempotencyKey: `t${++n}` })) as { terminal: { terminalId: string } };
  const id = terminal.terminalId;
  const reached = (): string =>
    fake.calls.filter((c) => c.op === "input").map((c) => String((c.args as { data?: string })?.data ?? c.args)).join("");
  const type = async (data: string): Promise<string> => {
    try {
      await h["terminal.input"]!(ctx, { terminalId: id, data });
      return "typed";
    } catch (e) {
      return codeOf(e);
    }
  };
  return { hn, ctx, id, type, reached, asked, allow: () => void (yes = true), folders, folder: (f: string) => void (folder = f), approveLast: () => commandAllow({ ...ctx, approvedBy: "usr_dana" } as Harness["ctx"], { ...last!, folder: folders[folders.length - 2] }) };
}

test("ordinary typing goes straight in", async () => {
  const w = await world();
  for (const data of ["ls\r", "git sta", "tus\r", "y\r", "echo 'it works!'\r"]) assert.equal(await w.type(data), "typed", data);
  assert.deepEqual(w.asked, []);
  assert.match(w.reached(), /git status/);
});

test("a delete typed with Enter waits for a person, and nothing reaches the terminal", async () => {
  const w = await world();
  assert.equal(await w.type("rm -rf /tmp/build\r"), "permission.needs_approval");
  assert.deepEqual(w.asked, ["rm -rf /tmp/build"]);
  assert.equal(w.reached(), "");
});

test("typed in pieces, with Enter last, it still waits; after a yes it goes in once", async () => {
  const w = await world();
  for (const data of ["rm ", "-r", "f /tmp/build"]) assert.equal(await w.type(data), "typed", data);
  assert.equal(await w.type("\r"), "permission.needs_approval");
  assert.doesNotMatch(w.reached(), /\r/);
  w.allow();
  assert.equal(await w.type("\r"), "typed");
  assert.match(w.reached(), /rm -rf \/tmp\/build\r$/);
});

test("a command that goes on over two lines is judged as one", async () => {
  const w = await world();
  assert.equal(await w.type("git \\\r"), "typed");
  assert.equal(await w.type("push origin main\r"), "permission.needs_approval");
});

test("a line that cannot be followed is not entered, until Ctrl-C starts it again", async () => {
  for (const data of ["\x1b[A\r", "\x10\r", "!!\r", "m -rf x\x1b[Hr\r"]) {
    const w = await world();
    assert.equal(await w.type(data), "validation.precondition_failed", JSON.stringify(data));
    assert.doesNotMatch(w.reached(), /\r/);
    assert.equal(await w.type("\x03ls\r"), "typed");
  }
});

test("a restart in the middle of a line does not let the rest through unread", async () => {
  const w = await world();
  assert.equal(await w.type("rm -rf "), "typed");
  forgetTyped();
  assert.equal(await w.type("/tmp/build\r"), "validation.precondition_failed");
});

test("a command is not run onto the end of a half typed line", async () => {
  const w = await world();
  await w.type("rm -rf ");
  await assert.rejects(() => h["terminal.run"]!(w.ctx, { terminalId: w.id, command: "/tmp/build" }), (e) => codeOf(e) === "validation.precondition_failed");
});

// guard's five ways round the first version (29 Dec 2026): each ran a delete in a real shell without anyone being asked
test("a key that can run a line by itself is not sent", async () => {
  for (const key of ["\x0f", "\x18", "\x16", "\x9b"]) {
    const w = await world();
    assert.equal(await w.type(`rm -rf /tmp/build${key}`), "validation.precondition_failed", JSON.stringify(key));
    assert.equal(w.reached(), "");
  }
});

test("a line that still goes on takes no run, and a command split over the two ways is not let through", async () => {
  for (const half of ["rm \\\r", "true ||\r", "true &&\r", "cat <<END\r", "(\r"]) {
    const w = await world();
    assert.equal(await w.type(half), "typed", JSON.stringify(half));
    await assert.rejects(() => h["terminal.run"]!(w.ctx, { terminalId: w.id, command: "-rf /tmp/build" }), (e) => codeOf(e) === "validation.precondition_failed", half);
  }
  for (const whole of ["echo \"it's\"\r", "cat <<END\rtext\rEND\r", "ls # don't\r", "echo ${HOME} \\( done\r"]) {
    const w = await world();
    assert.equal(await w.type(whole), "typed", JSON.stringify(whole));
    await h["terminal.run"]!(w.ctx, { terminalId: w.id, command: "ls" }).catch((e) => assert.notEqual((e as { error?: { details?: { reason?: string } } }).error?.details?.reason, "line_open", whole));
  }
});

// guard's second round: each of these edited the line in the check but not in the shell, or the other way round
test("only plain text, Enter and Ctrl-C are sent: nothing that edits a line or ends a program", async () => {
  for (const data of ["shre\t-u F\r", "rm\u{1F600}\x7f -rf V\r", "lsx\b\r", "true\x15", "\x04", "\x1b[200~rm -rf V;\x15true\x1b[201~\r", "\x1b[A", "\x0c"]) {
    const w = await world();
    assert.equal(await w.type(data), "validation.precondition_failed", JSON.stringify(data));
    assert.equal(w.reached(), "");
  }
  const w = await world();
  assert.equal(await w.type("echo é \u{1F600}\r\n"), "typed");
});

test("words from the history are not entered, in any form", async () => {
  for (const data of ["!*\r", "`!*`\r", "echo !$\r", "\"!!\"\r", "!-2\r", "^a^b\r"]) {
    const w = await world();
    assert.equal(await w.type(data), "validation.precondition_failed", data);
  }
  for (const data of ["echo 'it works!'\r", "echo $!\r", "ls [!a]*\r", "[ a != b ]\r", "! true\r"]) assert.equal(await (await world()).type(data), "typed", data);
});

// a shell can ignore Ctrl-C (trap '' INT, stty -isig, a program that catches it): what was to be cleared is judged with the next Enter
test("a delete typed before Ctrl-C still waits at the next Enter", async () => {
  for (const clear of ["type", "interrupt"]) {
    const w = await world();
    assert.equal(await w.type("rm -rf /tmp/build"), "typed");
    if (clear === "type") await w.type("\x03");
    else await h["terminal.interrupt"]!(w.ctx, { terminalId: w.id });
    await assert.rejects(() => h["terminal.run"]!(w.ctx, { terminalId: w.id, command: "ls" }), (e) => codeOf(e) === "validation.precondition_failed");
    assert.equal(await w.type("\r"), "permission.needs_approval", clear);
    assert.doesNotMatch(w.reached(), /\r/);
  }
});

test("a harmless line cleared with Ctrl-C leaves nothing to ask about", async () => {
  const w = await world();
  await w.type("git sta");
  assert.equal(await w.type("\x03ls\r"), "typed");
  assert.equal(await w.type("rm -rf /tmp/build"), "typed", "the cleared words went with that Enter");
  assert.deepEqual(w.asked, []);
});

test("a command too long to check as a whole is not entered", async () => {
  const w = await world();
  assert.equal(await w.type("rm \\\r"), "typed");
  let last = "typed";
  for (let i = 0; i < 6 && last === "typed"; i++) last = await w.type("\\\r".repeat(3000));
  assert.equal(last, "validation.precondition_failed");
  const many = await world();
  for (let i = 0; i < 40; i++) assert.equal(await many.type(`echo ${"x".repeat(900)}\r`), "typed", "old lines that have run do not fill it up");
});

test("a yes is for the folder it was asked in", async () => {
  const w = await world();
  assert.equal(await w.type("rm -rf build\r"), "permission.needs_approval");
  w.folder("/home/agent/a");
  assert.equal(await w.type("rm -rf build\r"), "permission.needs_approval");
  w.folder("/home/agent/b");
  w.approveLast();
  assert.equal(await w.type("rm -rf build\r"), "permission.needs_approval");
  assert.deepEqual(w.folders, [undefined, "/home/agent/a", "/home/agent/b"]);
});

test("an agent does not change what the keys of the terminal do", async () => {
  for (const command of ["stty erase q", "st''ty kill x", "bash -c 'stty werase z'", "bind '\"q\": backward-delete-char'", "set -o vi", "true; stty -icanon"]) {
    const w = await world();
    assert.equal(await w.type(`${command}\r`), "validation.precondition_failed", command);
    assert.equal(w.reached(), "");
    await w.type("\x03");
    await assert.rejects(() => h["terminal.run"]!(w.ctx, { terminalId: w.id, command }), (e) => codeOf(e) === "validation.precondition_failed", command);
  }
  const w = await world();
  for (const ordinary of ["stty size\r", "stty -a\r", "grep bind notes.txt\r", "set -e\r"]) assert.equal(await w.type(ordinary), "typed", ordinary);
});

test("Ctrl-C sent with the Enter does not take the line out of the check", async () => {
  const w = await world();
  assert.equal(await w.type("rm -rf /tmp/build\r\x03"), "permission.needs_approval");
  assert.equal(w.reached(), "");
});

test("a Ctrl-C dropped buffer grown past the checkable size is not added to", async () => {
  const w = await world();
  const part = "x".repeat(Math.floor(MAX_COMMAND_CHARS * 0.35)); // the kept half fits one part, not two
  assert.equal(await w.type(part + "\x03"), "typed");
  assert.equal(await w.type(part + "\x03"), "validation.precondition_failed");
});
