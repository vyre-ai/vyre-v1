// A chat that works in a folder on the person's own computer: the program starts in that folder, on that computer, and nowhere else. Vyre removes only folders it made itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { folderDevice, folderOfChat } from "../folder-chat.ts";
import { folderHere } from "../session.ts";
import { cliRelay } from "../../../host/src/compute/node.ts";
import type { NodeLauncher, NodeProc } from "../../../host/src/compute/node.ts";
import { claudeCode } from "../../../agent/src/drivers/cli/claude.ts";
import type { SessionSpec } from "../../../agent/src/turn-engine/types.ts";

const spec = (driver = "claude_code"): SessionSpec =>
  ({ threadId: "thr_1", asker: "usr_a", account: { driver } }) as unknown as SessionSpec;
const relay = (on = true) => ({
  devices: () => [{ deviceId: "dev_1", person: "usr_a", engines: ["claude_code", "codex"] }],
  connected: () => on,
  secure: () => true,
});
const folder = { path: "/Users/ann/site", deviceId: "dev_1", name: "site" };
const node = (id: string): string => `device:${id}`;
const temp = (): string => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-folder-")));

test("after a chat in a person's folder ends, is stopped or cannot start, every file in the folder is still there", async () => {
  const dataDir = temp();
  const theirs = temp();
  fs.writeFileSync(path.join(theirs, "keep.txt"), "mine");
  const made: string[] = [];
  const started: Array<{ cwd: string; at?: string }> = [];
  let fail = false;
  const launcher: NodeLauncher = {
    workFolder: (who, proc) => {
      const d = path.join(dataDir, "w", who, proc);
      fs.mkdirSync(d, { recursive: true });
      made.push(d);
      return d;
    },
    spawn: async (s) => {
      const { at } = s as { at?: string };
      started.push({ cwd: s.cwd!, ...(at !== undefined ? { at } : {}) });
      if (fail) throw new Error("no");
      return {
        pid: 1,
        stdout: (async function* () {})(),
        write: async () => undefined,
        endInput: () => undefined,
        exited: Promise.resolve({ code: 0, signal: null }),
        stderrTail: () => "",
        kill: () => undefined,
      } satisfies NodeProc;
    },
  };
  const said: Array<Record<string, unknown>> = [];
  const r = cliRelay({ launcher, dataDir, server: "http://space.test", log: () => undefined });
  const start = (c: string): void =>
    r.frame(
      { t: "cli_spawn", proc: `prc_${c.repeat(24)}`, argv: ["claude", "-p"], env: {}, person: "usr_a", cwd: theirs, at: theirs },
      (m) => said.push(m),
    );
  start("a");
  await r.stopAll();
  const again = cliRelay({ launcher, dataDir, server: "http://space.test", log: () => undefined });
  fail = true;
  again.frame(
    { t: "cli_spawn", proc: `prc_${"b".repeat(24)}`, argv: ["claude"], env: {}, person: "usr_a", at: theirs },
    (m) => said.push(m),
  );
  await again.stopAll();
  assert.equal(fs.readFileSync(path.join(theirs, "keep.txt"), "utf8"), "mine");
  assert.equal(started[0]!.at, theirs);
  assert.notEqual(started[0]!.cwd, theirs, "Vyre's own folder stays its own");
  assert.equal(said.find((m) => m["t"] === "cli_started")?.["at"], true, "the Space is told the folder was taken");
  assert.equal(fs.existsSync(made[0]!), false, "Vyre's own folder is removed");
});

test("the computer takes only a folder the person added there", () => {
  const added = temp();
  fs.mkdirSync(path.join(added, "in"));
  const other = temp();
  fs.symlinkSync(other, path.join(added, "out"));
  const access = { where: "own", added: [added] } as unknown as Parameters<typeof folderHere>[1];
  assert.equal(folderHere(added, access), added);
  assert.equal(folderHere(path.join(added, "in"), access), path.join(added, "in"));
  for (const no of [other, path.join(added, "out"), path.join(added, "gone"), `${added}-beside`, os.homedir()])
    assert.throws(() => folderHere(no, access), /not one you added|not on this computer/, no);
  assert.throws(() => folderHere(added, undefined), /not one you added|not on this computer/);
  assert.throws(() => folderHere(added, { where: "server", added: [added] } as never), /not one you added|not on this computer/);
});

test("Claude works with its own file tools in the folder", () => {
  const argv = claudeCode.command({ mcpUrl: "http://x", workFolder: "/Users/ann/site", model: null, resume: null, system: null, mode: "auto", planMode: false });
  assert.equal(argv[argv.indexOf("--add-dir") + 1], "/Users/ann/site");
  assert.equal(argv.includes("--tools"), false);
});

test("a folder chat runs on the computer that holds the folder, and says why when it cannot", () => {
  assert.deepEqual(folderDevice(folder, spec(), relay(), node), { nodeId: "device:dev_1", path: "/Users/ann/site" });
  assert.throws(() => folderDevice(folder, spec(), relay(false), node), { code: "engine.folder_off", message: /is off or Vyre is closed/ });
  assert.throws(() => folderDevice({ ...folder, deviceId: "dev_2" }, spec(), relay(), node), /is off or Vyre is closed/);
  assert.throws(() => folderDevice(folder, spec("anthropic_api"), relay(), node), /Claude sign-in for now/);
  assert.throws(() => folderDevice(folder, spec("codex"), relay(), node), /ChatGPT there comes later/);
  assert.throws(() => folderDevice("theirs", spec(), relay(), node), /another person's computer/);
});

test("only the owner's own computer folder is found, and another person's is told apart from no folder", async () => {
  const call =
    (answer: unknown) =>
    async (cap: string): Promise<unknown> => {
      if (cap === "threads.get") return { thread: { folderId: "fld_1" } };
      return cap === "files.folder.get" ? { folder: { name: "site" } } : answer;
    };
  const mine = { folders: [{ folderId: "fld_1", path: "/Users/ann/site", deviceId: "dev_1", name: "site" }] };
  assert.deepEqual(await folderOfChat(call(mine))(spec()), { ...folder, folderId: "fld_1" });
  assert.equal(await folderOfChat(call({ folders: [], theirs: true }))(spec()), "theirs");
  assert.equal(await folderOfChat(call({ folders: [] }))(spec()), null);
  await assert.rejects(folderOfChat(async (cap) => {
    if (cap === "threads.get") return { thread: { folderId: "fld_1" } };
    throw new Error("the look failed");
  })(spec()), /the look failed/);
});

/** Folders in Vyre: fld_1 holds fld_sub, which holds fld_deep. Only fld_1 was added from a computer. */
const tree = (added: unknown, on = "fld_1") => {
  const folders: Record<string, { name: string; parentId?: string }> = {
    fld_1: { name: "site" },
    fld_sub: { name: "src", parentId: "fld_1" },
    fld_deep: { name: "ui", parentId: "fld_sub" },
  };
  return async (cap: string, input: unknown): Promise<unknown> => {
    const id = (input as { folderId?: string }).folderId!;
    if (cap === "threads.get") return { thread: { folderId: "fld_deep" } };
    if (cap === "files.folder.get") return { folder: folders[id] };
    return id === on ? added : { folders: [] };
  };
};

test("a folder inside an added one is worked in at its own place on the computer, not in an empty one", async () => {
  const mine = { folders: [{ folderId: "fld_1", path: "/Users/ann/site", deviceId: "dev_1", name: "site" }] };
  assert.deepEqual(await folderOfChat(tree(mine))(spec()), { ...folder, path: "/Users/ann/site/src/ui", folderId: "fld_deep" });
  const pc = { folders: [{ folderId: "fld_1", path: "C:\\Users\\ann\\site", deviceId: "dev_1", name: "site" }] };
  assert.equal(((await folderOfChat(tree(pc))(spec())) as { path: string }).path, "C:\\Users\\ann\\site\\src\\ui");
  assert.equal(await folderOfChat(tree({ folders: [], theirs: true }))(spec()), "theirs");
});

test("a removed computer folder says so, and a chat that cannot be looked up does not run somewhere else", async () => {
  assert.equal(await folderOfChat(tree({ folders: [], removed: true }))(spec()), "removed");
  assert.throws(() => folderDevice("removed", spec(), relay(), node), /removed from Vyre/);
  const failing = (code: string) => folderOfChat(async () => Promise.reject(Object.assign(new Error("no"), { code })));
  assert.equal(await failing("validation.not_found")(spec()), null);
  await assert.rejects(failing("internal.unexpected")(spec()), /no/);
});
