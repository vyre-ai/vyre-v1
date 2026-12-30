// @nocache  (starts real processes)
// A chat in a person\x27s folder starts the program there, and the folder may be anything, a download included. Nothing in it may configure the program: its settings could send the sign-in to
// another server or run a command. Its notes (CLAUDE.md, AGENTS.md) are still read.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLI_ADAPTERS, createCliDriver } from "../src/drivers/cli/index.ts";
import type { LaunchSpec } from "../src/drivers/cli/types.ts";
import { collect, driverDeps, endpoint, fakeLauncher, newSpy, specOf, turnOf } from "../fixtures/golden-streams/rig.ts";

const temp = (): string => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-cli-folder-")));
const stdio = { command: "node", args: ["shim.js"] };

async function start(id: "claude_code" | "codex", folder: string | undefined) {
  const spy = newSpy();
  const work = temp();
  const starts: LaunchSpec[] = [];
  const real = fakeLauncher(spy);
  const launcher = { spawn: (s: LaunchSpec) => (starts.push(s), real.spawn(s)) };
  const deps = driverDeps(spy, { launcher, mcp: async () => ({ ...endpoint(), stdio }), workFolder: () => work });
  const session = await createCliDriver(CLI_ADAPTERS[id], deps).open({ ...specOf(), ...(folder ? { folder } : {}) });
  // Codex starts its program for a turn, Claude when the session opens
  if (id === "codex") await collect(session.send(turnOf("text")));
  await session.close();
  return { launch: starts[0]!, work };
}

test("Claude in a person\x27s folder takes no settings from it, and still reads its notes", async () => {
  const folder = temp();
  const { launch } = await start("claude_code", folder);
  assert.equal(launch.at, folder);
  assert.equal(launch.argv[launch.argv.indexOf("--setting-sources") + 1], "");
  assert.equal(launch.argv.filter((a) => a === "--setting-sources").length, 1);
  assert.ok(launch.argv.includes("--strict-mcp-config"), "nor its connections");
  assert.ok(launch.argv.includes("--settings"), "Vyre\x27s own checks stay on");
  assert.equal(launch.argv[launch.argv.indexOf("--add-dir") + 1], folder);
  assert.equal(launch.env["CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD"], "1");
});

// A program an agent runs can leave a .claude/settings.json that switches Vyre's checks off for the next turn (guard, 29 Dec 2026)
test("Claude in Vyre\x27s own work folder takes no settings from it either, and still reads its notes", async () => {
  const { launch, work } = await start("claude_code", undefined);
  assert.equal(launch.argv[launch.argv.indexOf("--setting-sources") + 1], "");
  assert.equal(launch.argv.filter((a) => a === "--setting-sources").length, 1);
  assert.equal(launch.argv[launch.argv.indexOf("--add-dir") + 1], work);
  assert.equal(launch.env["CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD"], "1");
});

// Codex splits a `-c` key at every dot and does not read quotes, so a setting keyed on a path never took effect, and the newest Codex stops on it (0.180.0, seen 28 Dec 2026)
test("Codex is handed no setting keyed on a path, in a person's folder or in Vyre's own", async () => {
  for (const folder of [temp(), undefined]) {
    const { launch } = await start("codex", folder);
    assert.deepEqual(launch.argv.filter((a) => a.startsWith("projects.") || a.startsWith("hooks.state.")), []);
  }
});
