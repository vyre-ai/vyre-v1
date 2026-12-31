// What Settings asks of the machine: the server in its box leaves a wish, and `vyre-server wish` (once a minute) reads it and answers. All the box can ask for is stable or beta, and one update.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { machineFiles } from "../../../host/src/seams/updates-wish.ts";

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "vyre-server");
const RELEASES = "https://github.com/vyre-ai/vyre-v1/releases";
const STABLE_FEED = `${RELEASES}/latest/download/`;
const BETA_FEED = `${RELEASES}/download/channel-beta/`;

// The container is a folder (box/), the update is a fake that notes how it was called, moves VERSION when told to and ends with the code a test chose.
function machine(t: { after(fn: () => void): void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-wish-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = (name: string): string => path.join(dir, name);
  const put = (name: string, text: string): void => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), text);
  };
  const get = (name: string): string => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), "utf8").trim() : "");
  put("channel", "stable\n");
  put("update-url", `${STABLE_FEED}\n`);
  put("current/VERSION", "2.0.0\n");
  put("state/.keep", "");
  put("box/.keep", "");
  const updater = (body = `printf '2.0.1\\n' > "$VYRE_DIR/current/VERSION"`): void =>
    put("current/bin/vyre-server", `#!/bin/sh\necho "$*" >> "$VYRE_DIR/calls"\n${body}\n`);
  updater();
  const run = (command = "cmd_wish", env: Record<string, string> = {}): string => {
    const box = [
      `dc() { case "$4" in head) [ -f "$DIR/box/wish" ] && head -c "$6" "$DIR/box/wish" ;; sh) cat > "$DIR/box/answer" ;; esac; }`,
    ].join("\n");
    const r = spawnSync("sh", ["-c", `. "${SERVER}"\n${box}\ntrap cleanup EXIT\n${command}`], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", VYRE_SOURCE_ONLY: "1", VYRE_TEST_MODE: "1", VYRE_DIR: dir, VYRE_WISH_WAIT: "0", ...env },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout + r.stderr;
  };
  const wish = (channel: string, chosen: number, press: number): void =>
    put("box/wish", `channel=${channel} chosen=${chosen} press=${press}\n`);
  const answer = (): Record<string, string> =>
    Object.fromEntries(get("box/answer").split(" ").map((p) => p.split("=") as [string, string]));
  const calls = (): string[] => get("calls").split("\n").filter(Boolean);
  return { put, get, run, wish, answer, calls, updater, at };
}

test("with no wish yet the machine answers, so Settings knows it is listened to", (t) => {
  const m = machine(t);
  m.run();
  assert.equal(m.answer()["state"], "idle");
  assert.equal(m.answer()["channel"], "stable");
  assert.equal(m.answer()["version"], "2.0.0");
  assert.deepEqual(m.calls(), []);
});

test("a choice of beta is saved with the built-in beta address, and nothing is installed", (t) => {
  const m = machine(t);
  m.wish("beta", 1, 0);
  m.run();
  assert.equal(m.get("channel"), "beta");
  assert.equal(m.get("update-url"), BETA_FEED);
  assert.equal(m.answer()["chosen"], "1");
  assert.deepEqual(m.calls(), []);
});

test("a press updates once, however often the wish is read, and an older press does nothing", (t) => {
  const m = machine(t);
  m.wish("stable", 0, 100);
  m.run();
  m.run();
  m.wish("stable", 0, 99);
  m.run();
  assert.deepEqual(m.calls(), ["update --yes"]);
  assert.equal(m.answer()["state"], "done");
  assert.equal(m.answer()["version"], "2.0.1");
  assert.equal(m.answer()["press"], "100");
});

test("a second press within ten minutes waits for its turn", (t) => {
  const m = machine(t);
  m.wish("stable", 0, 100);
  m.run("cmd_wish", { VYRE_WISH_WAIT: "600" });
  m.wish("stable", 0, 101);
  m.run("cmd_wish", { VYRE_WISH_WAIT: "600" });
  assert.equal(m.calls().length, 1);
  m.run();
  assert.equal(m.calls().length, 2, "it is done once the wait is over, not lost");
});

test("anything but one well formed line is ignored whole", (t) => {
  const m = machine(t);
  for (const bad of [
    "channel=nightly chosen=1 press=1\n",
    "channel=beta chosen=1 press=1 feed=https://evil.example/\n",
    "channel=beta chosen=1 press=1\nrm -rf /\n",
    "channel=beta chosen=1 press=$(id)\n",
    "channel=beta chosen=1234567890123 press=1\n",
    `channel=beta chosen=1 press=1${"0".repeat(500)}\n`,
    `channel=beta chosen=1 press=1${"\n".repeat(80)}x`,
    "channel=beta press=1\n",
  ]) {
    m.put("box/wish", bad);
    m.run();
    assert.equal(m.get("channel"), "stable", bad);
    assert.deepEqual(m.calls(), [], bad);
  }
});

test("a choice made by a command on the machine is not undone by the wish that is still there", (t) => {
  const m = machine(t);
  m.wish("beta", 5, 0);
  m.run();
  m.put("channel", "stable\n");
  m.put("update-url", `${STABLE_FEED}\n`);
  m.run();
  assert.equal(m.get("channel"), "stable");
  m.wish("beta", 6, 0);
  m.run();
  assert.equal(m.get("channel"), "beta", "a new choice in Settings is followed");
});

test("an address the person on the machine typed is not changed from the box", (t) => {
  const m = machine(t);
  m.put("update-url", "https://releases.example/x/\n");
  m.wish("beta", 1, 0);
  m.run();
  assert.equal(m.get("channel"), "stable");
  assert.equal(m.get("update-url"), "https://releases.example/x/");
  assert.equal(m.answer()["state"], "custom");
});

test("switched off on the machine, nothing is read and nothing runs; switching on starts the count again", (t) => {
  const m = machine(t);
  m.wish("stable", 999999999999, 999999999999);
  m.run();
  m.put("calls", "");
  m.wish("beta", 999999999999, 999999999999);
  m.run("cmd_settings_updates off");
  m.run();
  assert.equal(m.answer()["state"], "off");
  assert.equal(m.get("channel"), "stable");
  assert.deepEqual(m.calls(), []);
  m.run("cmd_settings_updates on");
  m.wish("stable", 1, 1);
  m.run();
  assert.equal(m.get("channel"), "stable", "a small number counts again after off and on");
  assert.equal(m.answer()["press"], "1");
});

test("while another update or a backup holds the lock nothing is changed, and the press is kept for later", (t) => {
  const m = machine(t);
  m.wish("beta", 1, 1);
  m.put("state/update.lock/pid", `${process.pid}\n`);
  const r = m.run("( cmd_wish ) && exit 1 || [ $? = 75 ]");
  assert.match(r, /another update or rollback is running/);
  assert.equal(m.get("channel"), "stable");
  assert.deepEqual(m.calls(), []);
});

test("how the update ended is said in one fixed word", (t) => {
  const cases: [string, string][] = [
    ["exit 4", "went-back"],
    ["exit 5", "failed"],
    ["echo 'vyre-server: could not reach https://x/stable.json; check' >&2; exit 1", "unreachable"],
    ["echo '2.0.1 did not start here and was rolled back on 24 Dec.'; exit 0", "went-back"],
    ["exit 0", "current"],
  ];
  for (const [body, state] of cases) {
    const m = machine(t);
    m.updater(body);
    m.wish("stable", 0, 7);
    m.run();
    assert.equal(m.answer()["state"], state, body);
  }
  const m = machine(t);
  m.updater("exit 75");
  m.wish("stable", 0, 7);
  m.run();
  m.updater();
  m.run();
  assert.equal(m.answer()["state"], "done", "a busy machine does not use up the press");
});

test("the server and the machine read each other: what one writes, the other obeys and answers", (t) => {
  const m = machine(t);
  const server = machineFiles(m.at("box"));
  server.ask({ channel: "beta", chosen: 1, press: 1 });
  m.put("box/wish", fs.readFileSync(m.at("box/updates-wish"), "utf8"));
  m.run();
  fs.copyFileSync(m.at("box/answer"), m.at("box/updates-answer"));
  assert.equal(m.get("channel"), "beta");
  assert.deepEqual(m.calls(), ["update --yes"]);
  const { at, ...answer } = server.answer(Date.now()) ?? { at: 0 };
  assert.ok(at > 0, "the server understood the answer");
  assert.deepEqual(answer, { state: "done", channel: "beta", version: "2.0.1", chosen: 1, press: 1 });
});
