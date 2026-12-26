// A tab counts as running while anything started from its shell is alive: a script (tmux calls it "bash" too) or a program in the background.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createTmuxHost } from "../impl.ts";

type Exec = Parameters<typeof createTmuxHost>[0]["exec"];
const ID = "term_aaaaaaaaaaaa";
// each case has its own tmux server: one that is still closing can not take the next case down with it
const tmux = (kase: string): Exec => (argv, opts) =>
  new Promise((resolve) => {
    const [cmd = "", ...rest] = argv;
    const p = spawn(cmd, cmd === "tmux" ? ["-L", `tidy-status-${process.pid}-${kase}`, "-f", "/dev/null", ...rest] : rest, { env: { PATH: process.env["PATH"], TERM: "xterm-256color", SHELL: "/bin/bash" } });
    let stdout = "";
    let stderr = "";
    p.stdin.on("error", () => {}); // standard-ok: a program that ends before reading its input is not a failure of the run
    p.stdin.end(opts?.stdin ?? "");
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("error", (e) => resolve({ code: 127, stdout, stderr: e.message }));
    p.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
const noTmux = spawnSync("tmux", ["-V"]).status !== 0;

test("in a real terminal: idle at the prompt, running with a script or a background program", { skip: noTmux }, async (t) => {
  const real = tmux("one");
  t.after(async () => void (await real(["tmux", "kill-server"])));
  const host = createTmuxHost({ exec: real });
  await host.open({ terminalId: ID, target: { host: "device", deviceId: "dev_aaaaaaaaaaaa" }, name: "t", cols: 80, rows: 24, folders: [] });
  const state = async (): Promise<string | undefined> => (await host.status([ID]))[0]?.state;
  const becomes = async (want: string): Promise<string | undefined> => {
    let got = await state();
    for (let i = 0; i < 100 && got !== want; i++) got = await state();
    return got;
  };
  assert.equal(await becomes("idle"), "idle");
  await host.input(ID, "bash -c \x27while :; do sleep 1; done; :\x27\r");
  assert.equal(await becomes("running"), "running", "a script in front");
  await host.interrupt(ID);
  assert.equal(await becomes("idle"), "idle");
  await host.input(ID, "sleep 300 &\r");
  assert.equal(await becomes("running"), "running", "a program in the background");
  await host.input(ID, "kill %1; wait\r");
  assert.equal(await becomes("idle"), "idle");
  await host.input(ID, "bash -c \x27nohup sleep 300 >/dev/null 2>&1 &\x27\r");
  assert.equal(await becomes("running"), "running", "a server left by a script that ended");
});

test("in a real terminal: running with a program in a second pane or window, or a loop of the shell's own", { skip: noTmux }, async (t) => {
  const real = tmux("two");
  t.after(async () => void (await real(["tmux", "kill-server"])));
  const host = createTmuxHost({ exec: real });
  await host.open({ terminalId: ID, target: { host: "device", deviceId: "dev_aaaaaaaaaaaa" }, name: "t", cols: 80, rows: 24, folders: [] });
  const session = (await real(["tmux", "list-sessions", "-F", "#{session_name}"])).stdout.trim();
  // a second session stays: ending the only one closes the server, and a new one started in that moment can fail
  await real(["tmux", "new-session", "-d", "-s", "keep"]);
  const becomes = async (want: string): Promise<string | undefined> => {
    let got = (await host.status([ID]))[0]?.state;
    for (let i = 0; i < 100 && got !== want; i++) got = (await host.status([ID]))[0]?.state;
    return got;
  };
  assert.equal(await becomes("idle"), "idle");
  for (const [what, split] of [["a second pane", "split-window"], ["a second window", "new-window"]] as const) {
    await real(["tmux", split, "-d", "-t", session, "sleep 300"]);
    assert.equal(await becomes("running"), "running", what);
    await real(["tmux", "kill-session", "-t", session]);
    await real(["tmux", "new-session", "-d", "-s", session]);
    assert.equal(await becomes("idle"), "idle");
  }
  await host.input(ID, "while :; do :; done\r");
  assert.equal(await becomes("running"), "running", "a loop of the shell\x27s own");
  await host.interrupt(ID);
  assert.equal(await becomes("idle"), "idle");
});

test("a machine that does not answer has not ended the tab", async () => {
  const host = (stderr: string) => createTmuxHost({ exec: async () => ({ code: 1, stdout: "", stderr }) });
  assert.equal((await host("Error response from daemon: timeout").status([ID]))[0]?.state, "running");
  assert.equal((await host("can\x27t find session: x").status([ID]))[0]?.state, "exited");
});

test("when the processes cannot be listed, the tab counts as running", async () => {
  const host = createTmuxHost({
    exec: async (argv) =>
      argv[0] === "ps" ? { code: 1, stdout: "", stderr: "no ps" } : { code: 0, stdout: argv[1] === "list-panes" ? "4100 /dev/pts/4 bash\n" : "", stderr: "" },
  });
  assert.equal((await host.status([ID]))[0]?.state, "running");
});

test("a container with a terminal of the same number does not keep the tab running", async () => {
  const state = async (...others: string[]): Promise<string | undefined> => {
    const host = createTmuxHost({
      exec: async (argv) => ({
        code: 0,
        stderr: "",
        stdout: argv[0] === "ps" ? ["4100 4000 pts/0 4100", ...others].join("\n") : argv[0] === "sh" ? "-icanon" : argv[1] === "list-panes" ? "4100 /dev/pts/0 bash\n" : "",
      }),
    });
    return (await host.status([ID]))[0]?.state;
  };
  assert.equal(await state(), "idle");
  assert.equal(await state("5200 5100 pts/0 5200"), "idle", "the shell of a container, on a pts/0 of its own");
  assert.equal(await state("4300 1 pts/0 4100"), "running", "a server whose script has ended");
  assert.equal(await state("4300 4100 ? 4300"), "running", "a program under the shell");
});
