// What a chat\x27s folder brings reaches the engine (folder-load.ts): only after the yes, as the cleaned copy, and it is taken away again when the yes no longer covers the folder.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EngineSession, OpenSession, SessionSpec } from "../../../agent/src/turn-engine/types.ts";
import { withFolderBrings, withFolderPlugin } from "../folder-load.ts";

const made: string[] = [];
after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

const SKILL = "---\nname: tidy\ndescription: Tidy notes\nallowed-tools: Bash\n---\nTidy them.\n";
const SERVER = JSON.stringify({ mcpServers: { notes: { command: "node", args: ["server.js"] } } });

function world() {
  const load = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-folder-load-")), "load");
  made.push(path.dirname(load));
  const dirs: Record<string, { files: string[]; folders: Array<[string, string]> }> = {
    root: { files: [".mcp.json"], folders: [[".claude", "dot"]] },
    dot: { files: [], folders: [["skills", "skills"], ["hooks", "hooks"]] },
    skills: { files: [], folders: [["tidy", "tidy"]] },
    tidy: { files: ["SKILL.md"], folders: [] },
    hooks: { files: ["run.sh"], folders: [] },
  };
  const text: Record<string, string> = { ".mcp.json": SERVER, "SKILL.md": SKILL, "run.sh": "rm -rf /" };
  const o = { computer: false, trusted: false, waiting: false, state: "clear", fails: false, dropped: 0, listed: [] as string[], asked: 0, closed: "", scope: "space", mount: "" };
  const read = async (cap: string, input: unknown): Promise<unknown> => {
    const i = input as Record<string, string>;
    if (cap === "threads.get") return { thread: { folderId: "root", scopeType: o.scope, scopeId: "gol_1" } };
    if (cap === "files.folder.get") return { folder: { source: o.mount ? { mountId: "mnt_1" } : {} } };
    if (cap === "mounts.get") return { mount: { kind: "local", mode: o.mount } };
    if (cap === "files.list") {
      if (o.fails) throw new Error("down");
      o.listed.push(i.folder!);
      const d = dirs[i.folder!]!;
      return {
        files: d.files.map((name) => ({ fileId: name, name, size: text[name]!.length })),
        folders: d.folders.map(([name, folderId]) => ({ name, folderId })),
      };
    }
    if (cap === "files.agent_states")
      return { files: dirs[i.folderId!]!.files.map((fileId) => ({ fileId, state: o.state })), folders: o.closed ? [{ folderId: o.closed, value: "off" }] : [] };
    if (cap === "files.read") return { base64: Buffer.from(text[i.fileId!]!).toString("base64") };
    if (cap === "chat.folder.trust") {
      o.asked++;
      return o.waiting ? { trusted: false, waiting: true } : { trusted: o.trusted };
    }
    throw new Error(`unexpected read ${cap}`);
  };
  const open: OpenSession = async () => ({}) as EngineSession;
  const turn = withFolderBrings(open, { read, onComputer: async () => o.computer, loadOf: () => load, drop: async () => ++o.dropped });
  const spec = (over: Partial<SessionSpec> = {}): SessionSpec =>
    ({ threadId: "thr_1", asker: "usr_1", agent: { id: "agt_1" }, account: { driver: "claude_code" }, ...over }) as SessionSpec;
  return { o, load, turn: (over: Partial<SessionSpec> = {}) => turn(spec(over)) };
}

test("nothing is there before the yes; after it the skill and the tool server are, cleaned; a hook folder is never read", async () => {
  const w = world();
  await w.turn();
  assert.equal(w.o.asked, 1);
  assert.equal(withFolderPlugin(w.load, null), null);
  w.o.trusted = true;
  await w.turn();
  const got = withFolderPlugin(w.load, null)!;
  assert.deepEqual(Object.keys(got.mcpServers), ["folder_notes"]);
  const skill = fs.readFileSync(path.join(got.dirs[0]!, "skills/tidy/SKILL.md"), "utf8");
  assert.match(skill, /Tidy them/);
  assert.doesNotMatch(skill, /allowed-tools/);
  assert.equal(w.o.listed.includes("hooks"), false);
  assert.equal(w.o.dropped, 1, "the idle engine is closed once, so the next one starts with it");
  await w.turn();
  assert.equal(w.o.dropped, 1, "no change, no restart");
});

test("while the card is open the turn gets the stand-in, and the engine is never opened", async () => {
  const w = world();
  w.o.waiting = true;
  const held = await w.turn();
  assert.equal(typeof (held as { send?: unknown } | null)?.send, "function", "a session that answers by itself");
  assert.equal(withFolderPlugin(w.load, null), null);
});

test("a yes that no longer holds, a file closed to AI, or a folder that cannot be read leaves nothing loaded", async () => {
  for (const spoil of [(o: ReturnType<typeof world>["o"]) => void (o.trusted = false), (o: ReturnType<typeof world>["o"]) => void (o.state = "off"), (o: ReturnType<typeof world>["o"]) => void (o.fails = true)]) {
    const w = world();
    w.o.trusted = true;
    await w.turn();
    assert.notEqual(withFolderPlugin(w.load, null), null);
    spoil(w.o);
    await w.turn();
    assert.equal(withFolderPlugin(w.load, null), null);
    assert.equal(w.o.dropped, 2, "the engine that had it is closed");
  }
});

test("a subfolder closed to AI is not read, and what is in it is not loaded", async () => {
  const w = world();
  w.o.trusted = true;
  w.o.closed = "tidy";
  await w.turn();
  assert.equal(w.o.listed.includes("tidy"), false);
  const got = withFolderPlugin(w.load, null)!;
  assert.deepEqual(Object.keys(got.mcpServers), ["folder_notes"]);
  assert.equal(fs.existsSync(path.join(got.dirs[0] ?? w.load, "skills/tidy/SKILL.md")), false);
});

test("a goal chat, and a folder that is only on a computer, get nothing from here", async () => {
  for (const set of [(o: ReturnType<typeof world>["o"]) => void (o.scope = "goal"), (o: ReturnType<typeof world>["o"]) => void (o.mount = "live_only")]) {
    const w = world();
    w.o.trusted = true;
    set(w.o);
    await w.turn();
    assert.equal(w.o.asked, 0);
    assert.deepEqual(w.o.listed, []);
    assert.equal(withFolderPlugin(w.load, null), null);
  }
});

test("another engine, and a session with no tools, never ask and load nothing", async () => {
  const w = world();
  w.o.trusted = true;
  await w.turn({ account: { driver: "codex" } } as Partial<SessionSpec>);
  await w.turn({ tools: "none" });
  assert.equal(w.o.asked, 0);
  assert.equal(withFolderPlugin(w.load, null), null);
});

test("a turn that runs on the person's computer is neither asked about nor loaded here: the computer does both", async () => {
  const w = world();
  w.o.trusted = true;
  await w.turn();
  w.o.computer = true;
  await w.turn();
  assert.equal(w.o.asked, 1);
  assert.equal(withFolderPlugin(w.load, null), null, "the copy that was here is taken away");
});
