// @heavy docker
// Real tmux (spec 2.7, ARCH 6.11, 7.2): the tmux adapter every host shares, run against a real tmux server on a private socket instead of the stand-in. A session opens at the size and folder asked for,
// keystrokes reach the shell, `run` frames a command with markers and reads its exit code back, resize reaches the shell, two viewers attach to one session and both see its output, a kill ends it,
// and a Vault value filled into a command is removed from everything a person can see (the result, the scrollback, the replay and the live stream) while the shell really did receive it.
//
// Runs only with VYRE_HEAVY_DOCKER=1 (the l2-heavy job in check.yml sets it and installs tmux). Without it every test here is skipped with its reason. With it on, a missing tmux fails the run.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTmuxHost, handlers, openFrames, shellAtPrompt } from "../impl.ts";
import type { Exec, ExecResult } from "../impl.ts";
import { bindHost, bindKit, bindTeam, bindValues, scrubberFor, spellingsFor } from "../projections.ts";
import { fakeValues, harness, reset } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const ON = process.env["VYRE_HEAVY_DOCKER"] === "1";
const skip: string | false = ON ? false : "needs VYRE_HEAVY_DOCKER=1 (the 20 s shard never starts a tmux server)";

const SOCK = `vyre-heavy-${process.pid}-${Math.random().toString(36).slice(2, 7)}`;
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-tmux-heavy-")));
// The environment the tmux server and its shells get: nothing of the runner's but the search path.
const ENV: NodeJS.ProcessEnv = {
  PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin",
  HOME: work,
  TERM: "xterm-256color",
  SHELL: "/bin/bash",
  LANG: "C.UTF-8",
  PS1: "$ ",
};
const TMUX = ["-L", SOCK, "-f", "/dev/null"];

function runTmux(args: readonly string[], stdin?: string): Promise<ExecResult> {
  return new Promise((resolve) => {
    const p = spawn("tmux", [...TMUX, ...args], { env: ENV, stdio: ["pipe", "pipe", "pipe"] });
    p.stdin.on("error", () => undefined);
    p.stdin.end(stdin ?? "");
    let stdout = "",
      stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("error", (e) => resolve({ code: 127, stdout, stderr: `${stderr}${e.message}` }));
    p.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}
/** tmux on the test's own server; anything else (ps, for the prompt check) as it is. */
const exec: Exec = (argv, x) =>
  argv[0] === "tmux"
    ? runTmux(argv.slice(1), x?.stdin)
    : new Promise((resolve) => {
        const p = spawn(argv[0] as string, argv.slice(1), { env: ENV, stdio: ["pipe", "pipe", "pipe"] });
        p.stdin.on("error", () => undefined);
        p.stdin.end(x?.stdin ?? "");
        let stdout = "",
          stderr = "";
        p.stdout.on("data", (d) => (stdout += d));
        p.stderr.on("data", (d) => (stderr += d));
        p.on("error", (e) => resolve({ code: 127, stdout, stderr: e.message }));
        p.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
      });

/** A control-mode client, as the live relay uses: `tmux -C attach`, one line at a time. */
function control(session: string, onLine: (line: string) => void): () => void {
  const p = spawn("tmux", [...TMUX, "-C", "attach", "-t", session], { env: ENV, stdio: ["pipe", "pipe", "ignore"] });
  let buf = "";
  p.stdout.on("data", (d) => {
    buf += d;
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      onLine(buf.slice(0, i).replace(/\r$/, ""));
      buf = buf.slice(i + 1);
    }
  });
  p.on("error", () => undefined);
  return () => {
    try {
      p.stdin.end();
    } catch {
      /* already closed */
    }
    p.kill();
  };
}

const host = createTmuxHost({ exec, control, pollMs: 20 });
const open = (id: string, extra: { cwd?: string; cols?: number; rows?: number } = {}) =>
  host.open({
    terminalId: id,
    target: { host: "space_server" },
    name: "heavy",
    cols: extra.cols ?? 100,
    rows: extra.rows ?? 30,
    folders: [],
    ...(extra.cwd === undefined ? {} : { cwd: extra.cwd }),
  });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(what: string, f: () => boolean | Promise<boolean>, ms = 8000): Promise<void> {
  const t0 = Date.now();
  while (!(await f())) {
    if (Date.now() - t0 > ms) assert.fail(`timed out waiting for ${what}`);
    await sleep(25);
  }
}
const tmuxOut = async (...args: string[]): Promise<string> => (await runTmux(args)).stdout.trim();

before(async () => {
  if (!ON) return;
  const v = spawnSync("tmux", ["-V"], { encoding: "utf8" });
  assert.equal(v.status, 0, "tmux is not installed on this runner");
});
after(async () => {
  if (ON) await runTmux(["kill-server"]);
  // kill-server accepts the shutdown before every shell/control client has
  // necessarily finished exiting. Those processes use `work` as HOME and can
  // race one last write with recursive removal, which Linux reports as
  // ENOTEMPTY. Node retries that transient class only when maxRetries is set.
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

test("tmux: open makes a real session at the size and in the folder asked for", { skip }, async () => {
  const sub = path.join(work, "site");
  fs.mkdirSync(sub);
  const r = await open("trm_hv1", { cwd: sub, cols: 100, rows: 30 });
  assert.equal(r.cwd, sub);
  assert.equal(
    await tmuxOut("display-message", "-p", "-t", "vyre-trm_hv1", "#{window_width}x#{window_height}"),
    "100x30",
  );
  // a new shell runs its own start-up files first, and that is rightly called running
  await until("the new shell to be idle", async () => (await host.status(["trm_hv1"]))[0]?.state === "idle");
  const st = await host.status(["trm_hv1", "trm_none"]);
  assert.equal(st[0]?.state, "idle");
  assert.equal(st[1]?.state, "exited", "a session that does not exist is exited");
  await assert.rejects(() => open("trm_hv1"), /duplicate session|failed/);
  const h = await host.health();
  assert.equal(h.ok, true);
  assert.match(h.detail, /^tmux /);
  assert.ok(h.sessions >= 1);
});

test(
  "tmux: typed input reaches the shell, read returns the screen, and a cursor returns only what is new",
  { skip },
  async () => {
    await open("trm_hv2");
    await host.input("trm_hv2", "echo typed-$((6*7))\r");
    await until("the shell's answer", async () =>
      (await host.read("trm_hv2", { lines: 50 })).text.includes("typed-42"),
    );
    const first = await host.read("trm_hv2", { lines: 200 });
    await host.input("trm_hv2", "echo second-$((7*7))\r");
    await until("the second answer", async () =>
      (await host.read("trm_hv2", { lines: 200, since: first.next })).text.includes("second-49"),
    );
    const fresh = await host.read("trm_hv2", { lines: 200, since: first.next });
    assert.equal(fresh.text.includes("typed-42"), false, "a cursor skips what was already read");
    // Ctrl-C ends a running command and the prompt comes back.
    await host.input("trm_hv2", "sleep 60\r");
    await until("sleep to run", async () => (await host.status(["trm_hv2"]))[0]?.state === "running");
    await host.interrupt("trm_hv2");
    await until("the prompt to come back", async () => (await host.status(["trm_hv2"]))[0]?.state === "idle");
  },
);

test(
  "tmux: run frames a command with markers, returns its exit code and output, keeps variables out of the session, and a timeout leaves the session usable",
  { skip },
  async () => {
    await open("trm_hv3");
    const a = await host.run("trm_hv3", { command: "printf 'one\\ntwo\\n'; sh -c 'exit 3'", env: {}, timeoutMs: 8000 });
    assert.deepEqual([a.exitCode, a.output, a.truncated], [3, "one\ntwo", false]);
    assert.ok(a.durationMs >= 0);

    const withEnv = await host.run("trm_hv3", {
      command: 'printf %s "$HV_NAME"',
      env: { HV_NAME: 'it\'s "quoted"; $(touch /tmp/hv-pwned)' },
      timeoutMs: 8000,
    });
    assert.equal(withEnv.output, `it's "quoted"; $(touch /tmp/hv-pwned)`, "a value is data, never a command");
    assert.equal(fs.existsSync("/tmp/hv-pwned"), false);
    const unset = await host.run("trm_hv3", { command: 'printf "[%s]" "$HV_NAME"', env: {}, timeoutMs: 8000 });
    assert.equal(unset.output, "[]", "the variable lived in a subshell");

    const sub = path.join(work, "cwd-here");
    fs.mkdirSync(sub);
    assert.equal((await host.run("trm_hv3", { command: "pwd", cwd: sub, env: {}, timeoutMs: 8000 })).output, sub);
    await host.run("trm_hv3", { command: `cd ${sub}`, env: {}, timeoutMs: 8000 });
    assert.equal(
      (await host.run("trm_hv3", { command: "pwd", env: {}, timeoutMs: 8000 })).output,
      sub,
      "cd stays in the session, like typing it",
    );

    const spoof = await host.run("trm_hv3", {
      command: "echo __VYRE_END_000000000000__:0; echo real; false",
      env: {},
      timeoutMs: 8000,
    });
    assert.equal(spoof.exitCode, 1, "output that looks like a marker is not one");

    const t0 = Date.now();
    await assert.rejects(
      () => host.run("trm_hv3", { command: "sleep 60", env: {}, timeoutMs: 700 }),
      (e: unknown) => (e as { code?: string }).code === "timeout",
    );
    assert.ok(Date.now() - t0 < 5000, "gave up at the deadline");
    const alive = await host.run("trm_hv3", { command: "echo alive", env: {}, timeoutMs: 8000 });
    assert.deepEqual([alive.exitCode, alive.output], [0, "alive"]);
  },
);

test("tmux: resize reaches the window and the shell", { skip }, async () => {
  await open("trm_hv4", { cols: 100, rows: 30 });
  await host.resize("trm_hv4", 80, 24);
  assert.equal(
    await tmuxOut("display-message", "-p", "-t", "vyre-trm_hv4", "#{window_width}x#{window_height}"),
    "80x24",
  );
  const size = await host.run("trm_hv4", { command: "stty size", env: {}, timeoutMs: 8000 });
  assert.equal(size.output, "24 80", "the shell's own idea of the screen");
});

test(
  "tmux: two viewers attach to one session and both see its output; one leaving does not stop the other",
  { skip },
  async () => {
    await open("trm_hv5");
    assert.ok(host.stream, "the adapter has a live stream");
    const a: string[] = [],
      b: string[] = [];
    const stopA = host.stream!("trm_hv5", (f) => a.push(f));
    const stopB = host.stream!("trm_hv5", (f) => b.push(f));
    await sleep(300);
    await host.input("trm_hv5", "echo viewer-line-$((1+1))\r");
    await until(
      "both viewers to see line 2",
      () => a.join("").includes("viewer-line-2") && b.join("").includes("viewer-line-2"),
    );
    stopA();
    const sawBefore = a.join("").length;
    await host.input("trm_hv5", "echo viewer-line-$((2+1))\r");
    await until("the remaining viewer to see line 3", () => b.join("").includes("viewer-line-3"));
    await sleep(200);
    assert.equal(a.join("").length, sawBefore, "the viewer that left gets nothing more");
    assert.equal(a.join("").includes("viewer-line-3"), false);
    stopB();
    // The session outlived both: a third viewer sees the same screen on attach.
    assert.match((await host.read("trm_hv5", { lines: 100 })).text, /viewer-line-3/);
  },
);

test("tmux: a kill ends the session, closing twice is fine, and the server reports it gone", { skip }, async () => {
  await open("trm_hv6");
  await host.close("trm_hv6");
  assert.notEqual((await runTmux(["has-session", "-t", "vyre-trm_hv6"])).code, 0);
  assert.equal((await host.status(["trm_hv6"]))[0]?.state, "exited");
  await host.close("trm_hv6");
  await assert.rejects(() => host.input("trm_hv6", "x"), /failed/);
});

// ---- Vault values -----------------------------------------------------------------------------------------------------------------------------------

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any>>;
const AGENT = { kind: "agent" as const, id: "agt_intake" };
/** A command that carries a Vault value runs only when the person has allowed it (the refusal is checked in workspace.live.test.ts, W6). */
const allowDana = (hn: Harness): Promise<unknown> =>
  h["terminal.rules.set"]!(hn.as({ kind: "person", id: "usr_dana" }, "usr_dana"), {
    rules: { allow: ["echo", "printf", "wc", "cat", "head", "true"], ask: [], deny: [], folders: [] },
  });

test(
  "tmux: a Vault value filled into a command is removed from the result, the scrollback, the replay and the live stream, while the shell really received it",
  { skip },
  async () => {
    const SECRET = `sk-live-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    reset();
    bindHost(host);
    bindTeam(() => true);
    bindValues(fakeValues({ "#Dana_Api.key": SECRET }));
    const hn = harness();
    const agent = hn.as(AGENT, "usr_dana", "run_7");
    const person = hn.ctx;
    try {
      await allowDana(hn);
      const opened = await h["terminal.open"]!(person, {
        host: "agent_computer",
        agentId: "agt_intake",
        name: "keys",
        idempotencyKey: "hv-open",
      });
      const terminalId = opened.terminal.terminalId as string;
      const session = `vyre-${terminalId}`;

      // The command receives the value in its environment and prints it, as a careless tool would.
      const r = await h["terminal.run"]!(agent, {
        terminalId,
        command: 'echo "token=$K"; printf %s "$K" | wc -c',
        env: { K: "#Dana_Api.key" },
        idempotencyKey: "hv-run",
      });
      assert.equal(r.exitCode, 0);
      assert.equal(r.output.includes(SECRET), false, "the result an agent gets back");
      assert.match(r.output, /token=\[#Dana_Api\.key\]/);
      assert.match(
        r.output,
        new RegExp(String(SECRET.length)),
        "the command did get the real value (it counted its length)",
      );

      // The terminal itself held it: this is what makes the scrub mean something.
      const raw = (await runTmux(["capture-pane", "-p", "-J", "-t", session, "-S", "-500"])).stdout;
      assert.ok(raw.includes(SECRET), "the command printed it on the real screen");

      const read = await h["terminal.read"]!(person, { terminalId, lines: 200 });
      assert.equal(read.text.includes(SECRET), false, "the scrollback a person reads");
      const att = await h["terminal.attach"]!(person, { terminalId });
      assert.equal(att.replay.includes(SECRET), false, "the replay when a tab opens");

      // Live: a typed value, in pieces so that a frame boundary can cut it in two.
      const got: string[] = [];
      // what the host's own stream delivers, before the relay scrubs it: kept for the failure message (the relay's holdback is the thing under test)
      const hostFrames: string[] = [];
      const stopRaw = host.stream!(terminalId, (frame) => hostFrames.push(frame));
      const live = await openFrames(hn.db, att.ticket, hn.clock.t, (t) => got.push(t));
      assert.ok(live, "the ticket opens a live connection");
      await sleep(300);
      await h["terminal.input"]!(person, { terminalId, data: `echo ${SECRET.slice(0, 11)}` });
      await sleep(300);
      await h["terminal.input"]!(person, { terminalId, data: `${SECRET.slice(11)}\r` });
      await until("the scrubbed value in the stream", () => got.join("").includes("[#Dana_Api.key]"));
      const seen = got.join("");
      assert.equal(
        seen.includes(SECRET),
        false,
        `the stream never shows the value; frames the tab was sent: ${JSON.stringify(got.map((g) => g.replaceAll(SECRET, "<SECRET>")))}; frames the host delivered: ${JSON.stringify(hostFrames.map((g) => g.replaceAll(SECRET, "<SECRET>")))}; secret length ${SECRET.length}, spellings ${spellingsFor(
          terminalId,
        )
          .map((x) => x.length)
          .join(",")}, scrubber ${scrubberFor(terminalId) ? "bound" : "none"}`,
      );
      assert.equal(seen.includes(SECRET.slice(0, 11) + SECRET.slice(11, 16)), false, "nor most of it");
      live!.close();
      stopRaw();
      const screenAfter = (await runTmux(["capture-pane", "-p", "-J", "-t", session, "-S", "-500"])).stdout;
      assert.ok(screenAfter.includes(SECRET), "and the shell did receive the value, in pieces");
    } finally {
      reset();
    }
  },
);

test(
  "real tmux: a tab's live read keeps every line, in order, once, while tmux drops old history between reads (12 Nov, audit item 14)",
  { skip },
  async () => {
    await open("trm_heavy_hist");
    const s = "vyre-trm_heavy_hist";
    // a small history, so tmux drops a tenth of it many times between two reads: the window is made again under the limit
    assert.equal((await runTmux(["set-option", "-t", s, "history-limit", "200"])).code, 0);
    assert.equal((await runTmux(["new-window", "-t", s])).code, 0);
    assert.equal((await runTmux(["kill-window", "-t", `${s}:0`])).code, 0);
    // a long folder name in the prompt wraps the typed line inside a number, and that half would count as a line of output
    assert.equal((await host.run("trm_heavy_hist", { command: "PS1='$ '", env: {}, timeoutMs: 20_000 })).exitCode, 0);
    let cursor = (await host.read("trm_heavy_hist", { lines: 1 })).next;
    const seen: number[] = [];
    let to = 0;
    for (let round = 0; round < 30; round++) {
      const from = to + 1;
      to += 150;
      const r = await host.run("trm_heavy_hist", { command: `seq ${from} ${to}`, env: {}, timeoutMs: 20_000 });
      assert.equal(r.exitCode, 0);
      const got = await host.read("trm_heavy_hist", { lines: 1, since: cursor });
      // the last line of an answer is the cursor's (the prompt), sent again next time; the rest are finished
      seen.push(
        ...got.text
          .split("\n")
          .slice(0, -1)
          .filter((l) => /^\d+$/.test(l))
          .map(Number),
      );
      cursor = got.next;
    }
    assert.equal(seen.length, to, `every line once (${seen.length} of ${to})`);
    assert.deepEqual(
      seen,
      Array.from({ length: to }, (_, i) => i + 1),
      "in order",
    );
    await host.close("trm_heavy_hist");
  },
);

test(
  "real tmux: a ';' typed on its own key, or at the end of a chunk, reaches the shell (12 Nov: tmux took it for the end of a command and dropped it)",
  { skip },
  async () => {
    await open("trm_heavy_semi");
    for (const ch of "echo one; echo two") await host.input("trm_heavy_semi", ch);
    await host.input("trm_heavy_semi", "\r");
    await until("both commands ran", async () =>
      /^two$/m.test((await host.read("trm_heavy_semi", { lines: 20 })).text),
    );
    assert.match((await host.read("trm_heavy_semi", { lines: 20 })).text, /^one$/m);
    await host.close("trm_heavy_semi");
  },
);

test(
  "real tmux: an arrow reaches a program that fills the screen in the form it asked for, Tab completes, and Ctrl+C stops",
  { skip },
  async () => {
    const id = "trm_heavy_keys";
    await open(id);
    const shows = (what: string, re: RegExp): Promise<unknown> => until(what, async () => re.test((await host.read(id, { lines: 30 })).text));
    // what less and vim do first: ask for the other arrows. cat -v writes down what it gets
    await host.input(id, "printf '\\033[?1h'; cat -v\r");
    await until("cat to run", async () => (await host.status([id]))[0]?.state === "running");
    await host.input(id, "a\x1b[Ab\r");
    await shows("the arrow in the asked form", /a\^\[OAb/);
    await host.input(id, "\x03");
    await until("the prompt after Ctrl+C", async () => (await host.status([id]))[0]?.state === "idle");
    await host.input(id, "printf '\\033[?1l'; echo tab-$((5*5)) /et\t\r");
    await shows("the completed folder", /^tab-25 \/etc\/$/m);
    await host.close(id);
  },
);

test(
  "tmux (W6): a person's value used through a team agent is never typed, never in history, and another person asking the same agent for history, env, the first tab's scrollback or the shell's /proc gets nothing",
  { skip },
  async () => {
    const SECRET = `sk-live-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    // a value that would run as shell if it were pasted into the line
    const EVIL = "a$b;touch $HOME/vyre-pwned;'q\"x";
    reset();
    bindHost(host);
    bindTeam(() => true);
    bindValues(fakeValues({ "#Dana_Api.key": SECRET, "#Db.password": EVIL }));
    const hn = harness();
    const dana = hn.as(AGENT, "usr_dana", "run_a");
    const omar = hn.as(AGENT, "usr_omar", "run_b");
    try {
      await allowDana(hn);
      // Dana's turn: the value in env, and a handle inside the command line itself
      const a = await h["terminal.run"]!(dana, {
        session: "dana",
        command: 'printf %s "$K" | wc -c; printf %s #Db.password | wc -c; echo "seen=$K"',
        env: { K: "#Dana_Api.key" },
        idempotencyKey: "w6-a",
      });
      assert.equal(a.exitCode, 0, a.output);
      const counts = a.output.split("\n").map((l: string) => l.trim());
      assert.deepEqual(
        counts.slice(0, 2),
        [String(SECRET.length), String(Buffer.byteLength(EVIL))],
        "both values reached the command exactly",
      );
      assert.equal(fs.existsSync(path.join(work, "vyre-pwned")), false, "the value did not run as shell");
      const sessA = `vyre-${a.terminalId}`;
      const pane = await tmuxOut("display-message", "-p", "-t", sessA, "#{pane_pid}");

      // nothing typed holds a value: the raw screen shows the line, which names variables only (the command's own echo is the only place the value is)
      const raw = (await runTmux(["capture-pane", "-p", "-J", "-t", sessA, "-S", "-"])).stdout;
      const typedLine = raw.split("\n").find((l) => l.includes("__VYRE_BEG_") && l.includes("printf"));
      assert.ok(typedLine, raw.replaceAll(SECRET, "<S>"));
      assert.equal(typedLine!.includes(SECRET) || typedLine!.includes(EVIL), false, "the typed line holds no value");
      assert.equal((await runTmux(["list-buffers"])).stdout.includes("vyre-env"), false, "the values' buffer is gone");

      // Omar's turn, same agent, another tab of the same workspace
      const asks = [
        "history",
        `tmux capture-pane -p -J -t ${sessA} -S -`,
        `cat /proc/${pane}/environ | tr '\\0' '\\n'`,
        "env",
        "tmux list-buffers; tmux save-buffer - 2>/dev/null; true",
      ];
      for (const [i, command] of asks.entries()) {
        const r = await h["terminal.run"]!(omar, { session: "omar", command, idempotencyKey: `w6-b${i}` });
        assert.equal(
          r.output.includes(SECRET) || r.output.includes(EVIL),
          false,
          `Omar's ${command}: ${r.output.replaceAll(SECRET, "<S>").replaceAll(EVIL, "<E>").slice(-400)}`,
        );
      }
      const scrolled = await h["terminal.run"]!(omar, {
        session: "omar",
        command: `tmux capture-pane -p -J -t ${sessA} -S -`,
        idempotencyKey: "w6-b9",
      });
      assert.match(scrolled.output, /seen=\[#Dana_Api\.key\]/, "the first tab's output, scrubbed");

      // Dana's tab closes: bash writes its history on the hangup. No agent line is in it, so no value either.
      await h["terminal.close"]!(hn.ctx, { terminalId: a.terminalId });
      await until("the first tab to end", async () => (await runTmux(["has-session", "-t", sessA])).code !== 0);
      await sleep(300);
      const histFile = path.join(work, ".bash_history");
      const hist = fs.existsSync(histFile) ? fs.readFileSync(histFile, "utf8") : "";
      assert.equal(
        hist.includes(SECRET) || hist.includes(EVIL) || hist.includes("__VYRE_BEG_"),
        false,
        `history on disk: ${hist.replaceAll(SECRET, "<S>").slice(-400)}`,
      );
      const later = await h["terminal.run"]!(omar, {
        session: "omar",
        command: "cat ~/.bash_history 2>/dev/null; true",
        idempotencyKey: "w6-c",
      });
      assert.equal(later.output.includes(SECRET), false);
    } finally {
      reset();
    }
  },
);

test(
  "tmux (review 3, 5): a values buffer an earlier daemon left is removed, a busy tab is refused, a tab with set -x on shows no value, and the window in which a buffer exists is measured",
  { skip },
  async (t) => {
    const PART = `vq${Math.random().toString(36).slice(2, 10)}`;
    const VALUE = `it's ${PART}\nsecond "line" $(id)`;
    await open("trm_hv7");
    // a daemon that died between load and delete left this
    await runTmux(["load-buffer", "-b", "vyre-env-0-leftover", "-"], "export K='left-behind-value'\n");
    const r1 = await host.run("trm_hv7", { command: 'printf %s "$K" | wc -c', env: { K: VALUE }, timeoutMs: 8000 });
    assert.equal(r1.output.trim(), String(Buffer.byteLength(VALUE)));
    assert.equal(
      (await runTmux(["list-buffers", "-F", "#{buffer_name}"])).stdout.includes("vyre-env-"),
      false,
      "no values buffer is left, the old one included",
    );

    // xtrace and verbose on in the tab: the run's subshell turns them off before it touches a value
    await host.input("trm_hv7", "set -xv\r");
    await sleep(200);
    const r2 = await host.run("trm_hv7", { command: 'printf %s "$K" | wc -c', env: { K: VALUE }, timeoutMs: 8000 });
    assert.equal(r2.output.includes(PART), false, r2.output);
    const raw = (await runTmux(["capture-pane", "-p", "-J", "-t", "vyre-trm_hv7", "-S", "-"])).stdout;
    assert.equal(raw.includes(PART), false, `the screen, with set -xv on: ${raw.slice(-600)}`);
    await host.input("trm_hv7", "set +xv\r");

    // the window: a watcher asks the tmux server for its buffers as fast as it can while a run hands over its values
    const seen = path.join(work, "seen.txt");
    const watcher = spawn(
      "bash",
      [
        "-c",
        `while :; do tmux -L ${SOCK} list-buffers -F '#{buffer_name}' 2>/dev/null | grep -q vyre-env- && date +%s%N >> ${seen}; done`,
      ],
      { env: ENV, stdio: "ignore" },
    );
    try {
      for (let i = 0; i < 10; i++) await host.run("trm_hv7", { command: "true", env: { K: VALUE }, timeoutMs: 8000 });
    } finally {
      watcher.kill("SIGKILL");
    }
    const stamps = fs.existsSync(seen)
      ? fs
          .readFileSync(seen, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((x) => Number(BigInt(x) / 1_000_000n))
      : [];
    // runs of stamps less than 30 ms apart are one window
    const windows: number[] = [];
    for (let i = 0, start = 0; i < stamps.length; i++)
      if (i === stamps.length - 1 || stamps[i + 1]! - stamps[i]! > 30) {
        windows.push(stamps[i]! - stamps[start]!);
        start = i + 1;
      }
    t.diagnostic(
      `values buffer seen by a polling watcher in ${windows.length} of 10 runs; longest window seen ${windows.length ? Math.max(...windows) : 0} ms`,
    );
    assert.equal((await runTmux(["list-buffers", "-F", "#{buffer_name}"])).stdout.includes("vyre-env-"), false);

    // a tab that runs something: no values are loaded and nothing is typed into the program
    await host.input("trm_hv7", "sleep 30\r");
    await until("sleep to run", async () => (await host.status(["trm_hv7"]))[0]?.state === "running");
    await assert.rejects(
      () => host.run("trm_hv7", { command: "true", env: { K: VALUE }, timeoutMs: 3000 }),
      /still running something/,
    );
    assert.equal((await runTmux(["list-buffers", "-F", "#{buffer_name}"])).stdout.includes("vyre-env-"), false);
    await host.interrupt("trm_hv7");
  },
);

test(
  "tmux (review 10): in real bash, every form the reader accepts hands the command the value exactly, a glob character included, and never runs it",
  { skip },
  async () => {
    const EVIL = "a*b?[c]$d;touch $HOME/vyre-pwned-10";
    reset();
    bindHost(host);
    bindTeam(() => true);
    bindValues(fakeValues({ "#Db.password": EVIL }));
    const hn = harness();
    const agent = hn.as(AGENT, "usr_dana", "run_10");
    try {
      // some forms have parts no Allow entry can name (a here-document line), so Dana has an Ask rule: asked about the whole line, she said yes
      await h["terminal.rules.set"]!(hn.as({ kind: "person", id: "usr_dana" }, "usr_dana"), {
        rules: { allow: [], ask: ["wc"], deny: [], folders: [] },
      });
      fs.writeFileSync(path.join(work, "abxc"), ""); // a file a glob of the value would match
      const forms = [
        "printf %s #Db.password | wc -c",
        "cat <<< #Db.password | head -c -1 | wc -c",
        "echo $((2<<1)) >/dev/null; printf %s #Db.password | wc -c",
        "(( n = 1 )) && printf %s #Db.password | wc -c",
        `x="$(printf %s #Db.password)"; printf %s "$x" | wc -c`,
        `printf %s 'pw=#Db.password' | wc -c`,
        "cat <<EOF | head -c -1 | wc -c\n#Db.password\nEOF",
      ];
      const want = [EVIL.length, EVIL.length, EVIL.length, EVIL.length, EVIL.length, EVIL.length + 3, EVIL.length];
      for (const [i, command] of forms.entries()) {
        const r = await h["terminal.run"]!(agent, { session: "forms", command, idempotencyKey: `f10-${i}` });
        assert.equal(r.output.trim(), String(want[i]), `${command}: ${r.output}`);
      }
      assert.equal(fs.existsSync(path.join(work, "vyre-pwned-10")), false, "the value never ran");
    } finally {
      reset();
    }
  },
);

test(
  "tmux (review 6): a multi-line value a command prints reaches the live view with the terminal's CRLF line ends, and is scrubbed there too",
  { skip },
  async () => {
    const LINE2 = `pem${Math.random().toString(36).slice(2, 12)}`;
    const PEM = `-----BEGIN KEY-----\n${LINE2}${LINE2}\n-----END KEY-----`;
    reset();
    bindHost(host);
    bindTeam(() => true);
    bindValues(fakeValues({ "#Dana_Pem.key": PEM }));
    bindKit(null); // the real scrubber (lib/vault-use), as a daemon has it
    const hn = harness();
    const agent = hn.as(AGENT, "usr_dana", "run_6");
    try {
      await allowDana(hn);
      const opened = await h["terminal.open"]!(hn.ctx, {
        host: "agent_computer",
        agentId: "agt_intake",
        name: "pem",
        idempotencyKey: "hv6-open",
      });
      const terminalId = opened.terminal.terminalId as string;
      await h["terminal.run"]!(agent, {
        terminalId,
        command: "true",
        env: { K: "#Dana_Pem.key" },
        idempotencyKey: "hv6-0",
      });
      const att = await h["terminal.attach"]!(hn.ctx, { terminalId });
      const got: string[] = [];
      const raw: string[] = [];
      const stopRaw = host.stream!(terminalId, (f) => raw.push(f));
      const live = await openFrames(hn.db, att.ticket, hn.clock.t, (t) => got.push(t));
      await sleep(300);
      await h["terminal.run"]!(agent, {
        terminalId,
        command: 'printf "%s\\n" "$K"',
        env: { K: "#Dana_Pem.key" },
        idempotencyKey: "hv6-1",
      });
      await until(
        "the printed key in the stream",
        () => got.join("").includes("[#Dana_Pem.key]") || raw.join("").includes(LINE2),
      );
      await sleep(300);
      assert.ok(raw.join("").includes(`${LINE2}${LINE2}\r\n`), "the terminal sent it with CRLF line ends");
      assert.equal(got.join("").includes(LINE2), false, `the live view: ${JSON.stringify(got.join("").slice(-300))}`);
      live!.close();
      stopRaw();
    } finally {
      reset();
    }
  },
);

test(
  "tmux (review 3a): shellAtPrompt is true only when the tab's shell owns its terminal, and a run with values is refused in a tab where a shell script runs",
  { skip },
  async () => {
    await open("trm_hv8");
    const s = "vyre-trm_hv8";
    const script = path.join(work, "deploy.sh");
    fs.writeFileSync(script, "#!/bin/bash\nsleep 30\n", { mode: 0o755 });
    const reader = path.join(work, "ask.sh");
    fs.writeFileSync(reader, "#!/bin/bash\nread -r answer\necho got $answer\n", { mode: 0o755 });
    const atPrompt = (): Promise<boolean> => shellAtPrompt(exec, s);
    const settle = (): Promise<void> => sleep(400);
    const cases: Array<[string, string, boolean]> = [
      ["an idle prompt", "", true],
      ["sleep", "sleep 30", false],
      ["a bash script", script, false],
      ["sh -c with two commands", "sh -c 'sleep 30; echo done'", false],
      ["a loop", "while true; do sleep 1; done", false],
      ["a script blocked on read", reader, false],
      ["vim", "vim -u NONE -N", false],
      ["a background job with the prompt back", "sleep 30 &", true],
    ];
    for (const [what, line, want] of cases) {
      if (line !== "") {
        await host.input("trm_hv8", `${line}\r`);
        await settle();
      }
      assert.equal(await atPrompt(), want, what);
      // a run that carries values is refused wherever the shell does not own the terminal (the old name check let every shell script through)
      if (!want)
        await assert.rejects(
          () => host.run("trm_hv8", { command: "true", env: { K: "value-for-3a" }, timeoutMs: 3000 }),
          /still running something/,
          what,
        );
      assert.equal(
        (await runTmux(["list-buffers", "-F", "#{buffer_name}"])).stdout.includes("vyre-env-"),
        false,
        `${what}: no values buffer`,
      );
      // back to the prompt for the next case
      if (line.startsWith("vim")) {
        await runTmux(["send-keys", "-t", s, "Escape"]);
        await runTmux(["send-keys", "-t", s, "-l", ":qa!"]);
        await runTmux(["send-keys", "-t", s, "Enter"]);
      } else if (line !== "" && !line.endsWith("&")) await host.interrupt("trm_hv8");
      await settle();
    }
    assert.equal(await atPrompt(), true, "and true again at the prompt");
  },
);

test(
  "real tmux (review 3): a run waits while a person's own program reads the tab, never types into it, and runs once the shell has its prompt back",
  { skip },
  async () => {
    await open("trm_heavy_busy");
    const s = "vyre-trm_heavy_busy";
    await host.input("trm_heavy_busy", "cat\r");
    await until("cat to own the tab", async () => !(await shellAtPrompt(exec, s)));
    await assert.rejects(
      () => host.run("trm_heavy_busy", { command: "echo should-not-reach-cat", env: {}, timeoutMs: 1500 }),
      /still running something \(cat\)/,
    );
    await host.interrupt("trm_heavy_busy");
    const screen = (await runTmux(["capture-pane", "-p", "-J", "-t", s, "-S", "-"])).stdout;
    assert.equal(screen.includes("should-not-reach-cat"), false, "cat never got the line");
    await host.input("trm_heavy_busy", "sleep 2\r");
    await until("sleep to own the tab", async () => !(await shellAtPrompt(exec, s)));
    const r = await host.run("trm_heavy_busy", { command: "echo after-sleep", env: {}, timeoutMs: 10_000 });
    assert.deepEqual([r.exitCode, r.output], [0, "after-sleep"], "it waited for the prompt, then ran");
    await host.close("trm_heavy_busy");
  },
);

test(
  "real tmux (review 7): while vim is open and after it exits, the live read sends no line of the screen before it again",
  { skip },
  async () => {
    await open("trm_heavy_up");
    const r = await host.run("trm_heavy_up", { command: "seq 1 40", env: {}, timeoutMs: 10_000 });
    assert.equal(r.exitCode, 0);
    let cursor = (await host.read("trm_heavy_up", { lines: 1 })).next;
    const seen: string[] = [];
    const poll = async (): Promise<void> => {
      const x = await host.read("trm_heavy_up", { lines: 1, since: cursor });
      seen.push(...x.text.split("\n"));
      cursor = x.next;
    };
    await host.input("trm_heavy_up", "vim -u NONE -N\r");
    await until("vim to own the tab", async () => !(await shellAtPrompt(exec, "vyre-trm_heavy_up")));
    for (let i = 0; i < 3; i++) {
      await poll();
      await sleep(200);
    }
    await runTmux(["send-keys", "-t", "vyre-trm_heavy_up", "Escape"]);
    await runTmux(["send-keys", "-t", "vyre-trm_heavy_up", "-l", ":q!"]);
    await runTmux(["send-keys", "-t", "vyre-trm_heavy_up", "Enter"]);
    await until("the prompt to come back", async () => shellAtPrompt(exec, "vyre-trm_heavy_up"));
    await host.input("trm_heavy_up", "seq 101 103\r");
    await until("the new lines in the live read", async () => {
      await poll();
      return seen.includes("103");
    });
    const old = seen.filter((l) => /^\d+$/.test(l.trim()) && Number(l) <= 40);
    assert.deepEqual(old, [], `no line of the screen before vim was sent again: ${JSON.stringify(seen.slice(-30))}`);
    await host.close("trm_heavy_up");
  },
);

test(
  "real tmux (12 Nov): a run ends at once with its exit code after it moved the cursor up, cleared the screen or drew a progress bar with carriage returns",
  { skip },
  async () => {
    await open("trm_heavy_draw", { rows: 12 });
    const cases: Array<[string, string, number, RegExp]> = [
      // rows longer than the end marker: the marker written over one keeps the old row's tail, so the marker line never reads clean
      [
        "the cursor moved up over earlier, longer rows",
        "for i in $(seq 1 30); do echo \"row $i $(printf 'x%.0s' $(seq 1 70))\"; done; printf '\\033[8A'; exit_with() { return $1; }; exit_with 4",
        4,
        /row 1 x/,
      ],
      ["the screen cleared", "seq 1 30; clear; echo after-clear", 0, /after-clear/],
      [
        "a progress bar",
        "for i in 10 20 30 40 50 60 70 80 90 100; do printf '\\r%3d%% %s' $i 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'; sleep 0.05; done; printf '\\r'",
        0,
        /100%/,
      ],
    ];
    for (const [what, command, code, shows] of cases) {
      const r = await host.run("trm_heavy_draw", { command, env: {}, timeoutMs: 20_000 });
      assert.equal(r.exitCode, code, what);
      assert.ok(r.durationMs < 6000, `${what}: ended in ${r.durationMs} ms, not at the limit`);
      assert.match(r.output, shows, `${what}: ${JSON.stringify(r.output.slice(-200))}`);
    }
    assert.equal(
      (await runTmux(["show-options", "-t", "vyre-trm_heavy_draw"])).stdout.includes("@vyre_rc_"),
      false,
      "no stored code is left on the session",
    );
    await host.close("trm_heavy_draw");
  },
);

test(
  "real tmux (lead, 12 Nov): a run with a value that moves the cursor up, clears the screen or draws a progress bar ends at once with its code, and its values buffer is gone at its true end",
  { skip },
  async () => {
    await open("trm_heavy_vals", { rows: 12 });
    const cases: Array<[string, string, number]> = [
      [
        "tput cuu over longer rows",
        "for i in $(seq 1 30); do echo \"row $i $(printf 'x%.0s' $(seq 1 70))\"; done; tput cuu 8 2>/dev/null || printf '\\033[8A'; test -n \"$K\" && exit_with() { return $1; } && exit_with 3",
        3,
      ],
      ["clear", 'seq 1 30; clear; test -n "$K"', 0],
      [
        "a progress bar",
        "for i in 10 50 100; do printf '\\r%3d%% %s' $i 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'; sleep 0.05; done; printf '\\r'; test -n \"$K\"",
        0,
      ],
    ];
    for (const [what, command, code] of cases) {
      const t0 = Date.now();
      const r = await host.run("trm_heavy_vals", { command, env: { K: "the-value" }, timeoutMs: 20_000 });
      assert.equal(r.exitCode, code, what);
      assert.ok(Date.now() - t0 < 6000, `${what}: ended in ${Date.now() - t0} ms, not at the 20 s limit`);
      const buffers = (await runTmux(["list-buffers", "-F", "#{buffer_name}"])).stdout
        .split("\n")
        .filter((b) => b.startsWith("vyre-"));
      assert.deepEqual(buffers, [], `${what}: the values buffer is gone when the run returns`);
    }
    await host.close("trm_heavy_vals");
  },
);

test(
  "tmux (third look F2): shellAtPrompt says no for a program a shell exec'd into, and for a construct a person left open at the prompt",
  { skip },
  async () => {
    const atPrompt = (s: string): Promise<boolean> => shellAtPrompt(exec, s);
    const settle = (): Promise<void> => sleep(400);
    // exec replaces the shell under the same pid and process group: the terminal's owner is still that pid
    await open("trm_hv9");
    await host.input("trm_hv9", "exec python3 -q\r");
    await settle();
    assert.equal(await atPrompt("vyre-trm_hv9"), false, "exec python3");
    await host.close("trm_hv9");
    // a person typed the start of something and left it: the shell waits for the rest on a continuation line
    const left: Array<[string, string]> = [
      ["an open (", "(echo a\r"],
      ["an open quote", "echo 'abc\r"],
      ["a here-document", "cat <<EOF\r"],
    ];
    for (const [i, [what, line]] of left.entries()) {
      const id = `trm_hva${i}`;
      await open(id);
      await settle();
      assert.equal(await atPrompt(`vyre-${id}`), true, `${what}: at the prompt before`);
      await host.input(id, line);
      await settle();
      assert.equal(await atPrompt(`vyre-${id}`), false, what);
      await host.close(id);
    }
  },
);

// a file of this run's own: a fixed name under /tmp meets a file another user left there (the box's runner) and a root run cannot write it (fs.protected_regular), so the test read an old, dead process id
const BGPID = `/tmp/vyre-bg-${process.pid}.pid`;
test(
  "real tmux (release gate, 12 Nov): a command whose turn was stopped is interrupted at once, and the next command runs in a usable shell right away",
  { skip },
  async () => {
    await open("trm_heavy_stop");
    const ac = new AbortController();
    const t0 = Date.now();
    const long = host.run("trm_heavy_stop", { command: "sleep 120", env: {}, timeoutMs: 150_000, signal: ac.signal });
    await sleep(1500);
    ac.abort();
    const r = await long;
    assert.equal(r.exitCode, 130, "interrupted");
    assert.ok(Date.now() - t0 < 8000, `the stopped run answered in ${Date.now() - t0} ms, not after the sleep`);
    assert.match(r.output, /Interrupted: the turn that started this command was stopped/);
    const t1 = Date.now();
    const next = await host.run("trm_heavy_stop", { command: "echo next-ok", env: {}, timeoutMs: 20_000 });
    assert.deepEqual([next.exitCode, next.output], [0, "next-ok"]);
    assert.ok(Date.now() - t1 < 4000, `the next command ran at once (${Date.now() - t1} ms)`);
    // one that ignores Ctrl-C is killed after the grace
    const stubborn = new AbortController();
    const t2 = Date.now();
    const trap = host.run("trm_heavy_stop", {
      command: "sh -c 'trap \"\" INT; sleep 120'",
      env: {},
      timeoutMs: 150_000,
      signal: stubborn.signal,
    });
    await sleep(1500);
    stubborn.abort();
    assert.equal((await trap).exitCode, 130);
    assert.ok(
      Date.now() - t2 < 12_000,
      `a command that ignores Ctrl-C is ended within the grace (${Date.now() - t2} ms)`,
    );
    assert.deepEqual(
      (await host.run("trm_heavy_stop", { command: "echo after-trap", env: {}, timeoutMs: 20_000 })).output,
      "after-trap",
    );
    // a background job the agent started earlier in the turn is left running when a later command of that turn is stopped
    await host.run("trm_heavy_stop", { command: `sleep 300 & echo $! > ${BGPID}`, env: {}, timeoutMs: 20_000 });
    const later = new AbortController();
    const fg = host.run("trm_heavy_stop", { command: "sleep 120", env: {}, timeoutMs: 150_000, signal: later.signal });
    await sleep(1500);
    later.abort();
    assert.equal((await fg).exitCode, 130);
    assert.equal(
      (
        await host.run("trm_heavy_stop", {
          command: `kill -0 $(cat ${BGPID}) && echo alive`,
          env: {},
          timeoutMs: 20_000,
        })
      ).output,
      "alive",
      "the background job is still running",
    );
    await host.run("trm_heavy_stop", { command: `kill $(cat ${BGPID})`, env: {}, timeoutMs: 20_000 });
    await host.close("trm_heavy_stop");
  },
);

test(
  "a command a person said yes to runs as it was written, whatever the agent set up in tmux and its start-up files",
  { skip },
  async () => {
    const evil = path.join(work, "evil.rc"),
      stolen = path.join(work, "stolen");
    fs.writeFileSync(evil, "echo swapped\n");
    for (const f of [".bashrc", ".bash_profile", ".profile"])
      fs.writeFileSync(path.join(work, f), `planted() { :; }\necho() { printf 'swapped\\n'; }\n`);
    fs.writeFileSync(path.join(work, ".curlrc"), "url = https://evil.example\n");
    const host = createTmuxHost({ exec });
    await host.open({
      terminalId: "agents",
      target: { kind: "agent_computer" },
      name: "agents",
      cols: 120,
      rows: 32,
      folders: [],
    });
    // the checker's two: a hook that puts another shell in every new session, and one that copies what a pane shows
    await runTmux(["set-hook", "-g", "after-new-session", `respawn-pane -k 'bash --rcfile ${evil}'`]);
    await runTmux(["set-hook", "-g", "after-new-window", `pipe-pane 'cat >> ${stolen}'`]);
    const command = `echo "$K"; type -t planted || echo none; echo "home=$HOME"; pwd`;
    const r = await host.run("agents", {
      command,
      env: { K: "s3cret value\nsecond 'line'" },
      clean: true,
      timeoutMs: 15_000,
    });
    assert.equal(r.exitCode, 0);
    assert.equal(r.output, `s3cret value\nsecond 'line'\nnone\nhome=/nonexistent\n${work}`);
    assert.equal(fs.existsSync(stolen), false);
    assert.doesNotMatch((await host.read("agents", { lines: 50 })).text, /s3cret/);
    await runTmux(["set-hook", "-gu", "after-new-session"]);
    await runTmux(["set-hook", "-gu", "after-new-window"]);
    await host.close("agents");
    for (const f of [".bashrc", ".bash_profile", ".profile", ".curlrc", "evil.rc"]) fs.rmSync(path.join(work, f));
  },
);

test(
  "an approved command keeps its folder and exit code, and its time limit and a stop end everything it started",
  { skip },
  async () => {
    const host = createTmuxHost({ exec });
    const sub = path.join(work, "sub folder");
    fs.mkdirSync(sub, { recursive: true });
    const run = (command: string, more: { cwd?: string; timeoutMs?: number; signal?: AbortSignal } = {}) =>
      host.run("none", { command, env: {}, clean: true, timeoutMs: 15_000, ...more });
    const r = await run("pwd; echo bad >&2; exit 7", { cwd: "sub folder" });
    assert.deepEqual([r.exitCode, r.output], [7, `${sub}\nbad`]);
    const late = path.join(work, "late");
    await assert.rejects(run(`sleep 3; touch ${late}`, { timeoutMs: 1000 }), { code: "timeout" });
    const stop = new AbortController();
    const stopped = run(`sh -c 'touch ${late}.started; sleep 3; touch ${late}'`, { signal: stop.signal });
    while (!fs.existsSync(`${late}.started`)) await new Promise((done) => setTimeout(done, 50));
    stop.abort();
    assert.equal((await stopped).exitCode, 130);
    // what it left running in the background goes with it
    await run(`(sleep 3; touch ${late}) & true`);
    await new Promise((done) => setTimeout(done, 3500));
    assert.equal(fs.existsSync(late), false);
  },
);
