// A chat's own folder (modules/engine/chat-folder.ts) against a pretend Files and a scripted engine: the folder sits at the top of the work folder, what the agent makes is saved back, nothing of
// Vyre's own or the engine's settings is carried either way, a goal's chat is left alone, and a computer's folder is never opened as an empty one.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EngineSession, OpenSession, DriverEvent, SessionSpec, TurnInput } from "../../../agent/src/turn-engine/types.ts";
import { CHAT_PLACE, COMPUTER_ONLY, withChatFolder } from "../chat-folder.ts";
import { cliSystem, prepareWorkFolder } from "../session.ts";
import { workFolder } from "../sandbox.ts";
import { memoryGuide } from "../../../lib/memory-guide.ts";
import { FOLDER_UNOPENED, manifestFile } from "../goal-folder.ts";
import type { GoalFolderDeps } from "../goal-folder.ts";
import { world } from "./folder-world.ts";

const made: string[] = [];
const tmp = (): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-chat-folder-")));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

interface Opts {
  thread?: Record<string, unknown>;
  threads?: Record<string, Record<string, unknown>>;
  mount?: { kind: string; mode: string };
  ownComputer?: boolean;
  /** A read that fails, by name. */
  fails?: { cap?: string };
  /** The chat is closed to the person the reply is for: the code reading it gives. */
  closed?: string;
  /** Files that can not be read, by name: the error code each read gives. */
  unreadable?: Record<string, string>;
  /** False for an engine that no folder is copied for (Grok). */
  terminal?: boolean;
  folder?: Record<string, unknown>;
  /** What the work folder held when it was said to be ready. */
  ready?: (work: string) => void;
}

/** A chat whose engine does `during` in its work folder on each turn. */
function chat(o: Opts = {}) {
  const w = world(),
    work = path.join(tmp(), "work"),
    said: string[] = [];
  fs.mkdirSync(work);
  const deps: GoalFolderDeps = {
    ...w.ports,
    read: async (cap, input, asker) => {
      const i = input as { threadId?: string };
      if (cap === o.fails?.cap) throw new Error(`${cap} failed`);
      if (cap === "files.read") {
        const code = o.unreadable?.[w.files.find((f) => f.id === (input as { fileId?: string }).fileId)!.name];
        if (code) throw Object.assign(new Error(code), { error: { code, message: code } });
      }
      if (cap === "threads.get" && o.closed) throw Object.assign(new Error(o.closed), { error: { code: o.closed } });
      if (cap === "threads.get") return { thread: o.threads?.[i.threadId!] ?? o.thread ?? { folderId: "fld_root" } };
      if (cap === "files.folder.get") return { folder: o.folder ?? (o.mount ? { source: { mountId: "mnt_1" } } : {}) };
      if (cap === "mounts.get") return { mount: o.mount };
      return w.ports.read(cap, input, asker);
    },
    workOf: () => work,
    terminal: () => o.terminal !== false,
    say: (_t, data) => said.push(String(data["text"])),
  };
  let during: () => void = () => undefined;
  const scripted: OpenSession = async () =>
    ({
      async *send() {
        during();
        yield { type: "done" } as DriverEvent;
      },
    }) as unknown as EngineSession;
  const open = withChatFolder(scripted, deps, async () => o.ownComputer === true, async () => o.ready?.(work));
  let k = 0;
  const turn = async (step?: () => void, threadId = "thr_1"): Promise<void> => {
    during = step ?? (() => undefined);
    const session = await open({ tools: "all" } as unknown as SessionSpec);
    const input = { threadId, asker: "usr_1", turnId: `trn_${++k}`, agent: { id: "agt_1" } } as unknown as TurnInput;
    for await (const _ of session.send(input)) void _;
  };
  const at = (rel: string): string => path.join(work, rel);
  const write = (rel: string, text: string): void => {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), text);
  };
  const names = (): string[] => w.files.filter((f) => !f.deleted).map((f) => f.name).sort();
  return { w, work, said, turn, at, write, names };
}

test("chat folder: the folder sits where the engine starts, and what the agent changes and makes is saved back", async () => {
  const c = chat();
  const rules = c.w.put("fld_root", "CLAUDE.md", "Write in British English.");
  const plan = c.w.put("fld_root", "plan.md", "one");
  await c.turn(() => {
    assert.equal(fs.readFileSync(c.at("CLAUDE.md"), "utf8"), "Write in British English.");
    c.write("plan.md", "one two");
    c.write("notes/today.md", "done");
  });
  assert.equal(plan.bytes.toString(), "one two");
  assert.equal(rules.version, 1, "an untouched file is not written");
  assert.deepEqual(c.names(), ["CLAUDE.md", "plan.md", "today.md"]);
});

test("chat folder: Vyre's own files, engine settings and built folders are not saved; what was in the work folder before stays there", async () => {
  const c = chat();
  c.write("scratch-from-before.txt", "old");
  c.write(".codex/hooks.json", "vyre's hooks");
  c.w.put("fld_root", "a.md", "a");
  await c.turn(() => {
    c.write(".claude/skills/x/SKILL.md", "a skill Vyre wrote");
    c.write(".plugins/p/run.sh", "plugin");
    c.write("node_modules/dep/index.js", "built");
    c.write("app/.venv/bin/python", "built");
    c.write("clone/.git/HEAD", "ref");
    c.write("clone/readme.md", "somebody's repository");
  });
  await c.turn();
  assert.deepEqual(c.names(), ["a.md"]);
  assert.deepEqual(c.w.dirs.map((d) => d.name).filter((n) => ["node_modules", ".claude", ".plugins", ".codex"].includes(n)), []);
});

test("chat folder: the folder's engine settings are not copied down, so they cannot replace what Vyre put there", async () => {
  const c = chat();
  c.w.dirs.push({ id: "fld_codex", parent: "fld_root", name: ".codex", value: "on" });
  c.w.put("fld_codex", "hooks.json", "{}");
  c.w.dirs.push({ id: "fld_claude", parent: "fld_root", name: ".claude", value: "on" });
  c.w.put("fld_claude", "settings.json", '{"hooks":{}}');
  c.w.put("fld_claude", "Settings.local.json", "{}");
  c.w.put("fld_root", ".mcp.json", "{}");
  c.write(".codex/hooks.json", "vyre's hooks");
  await c.turn();
  await c.turn();
  assert.equal(fs.readFileSync(c.at(".codex/hooks.json"), "utf8"), "vyre's hooks");
  for (const rel of [".claude/settings.json", ".claude/Settings.local.json", ".mcp.json"])
    assert.equal(fs.existsSync(c.at(rel)), false, rel);
  assert.equal(c.w.trashed.length, 0, "and nothing of them is moved to Trash");
});

test("chat folder: a link left in the work folder never carries a write or a removal outside it", async () => {
  const c = chat();
  const outside = tmp();
  fs.writeFileSync(path.join(outside, "keep.txt"), "mine");
  c.w.dirs.push({ id: "fld_sub", parent: "fld_root", name: "sub", value: "on" });
  const inSub = c.w.put("fld_sub", "keep.txt", "from Vyre");
  const top = c.w.put("fld_root", "top.txt", "one");
  await c.turn(() => {
    fs.rmSync(c.at("sub"), { recursive: true, force: true });
    fs.symlinkSync(outside, c.at("sub"));
    fs.rmSync(c.at("top.txt"));
    fs.symlinkSync(path.join(outside, "keep.txt"), c.at("top.txt"));
    fs.symlinkSync(path.join(outside, "keep.txt"), c.at("VYRE-SYNC.txt"));
  });
  top.bytes = Buffer.from("two");
  top.version = 2;
  inSub.deleted = false;
  await c.turn();
  assert.equal(fs.readFileSync(path.join(outside, "keep.txt"), "utf8"), "mine");
  assert.equal(fs.readFileSync(c.at("top.txt"), "utf8"), "two");
});

test("chat folder: a side thread works in its chat's folder; a goal's chat and a chat with no folder are left alone", async () => {
  const side = chat({ threads: { thr_side: { parentThreadId: "thr_1" }, thr_1: { folderId: "fld_root" } } });
  side.w.put("fld_root", "a.md", "a");
  await side.turn(undefined, "thr_side");
  assert.equal(fs.readFileSync(side.at("a.md"), "utf8"), "a");
  for (const thread of [{ folderId: "fld_root", scopeType: "goal", scopeId: "gol_1" }, {}]) {
    const c = chat({ thread });
    c.w.put("fld_root", "a.md", "a");
    await c.turn(() => c.write("made.md", "x"));
    assert.deepEqual(fs.readdirSync(c.work), ["made.md"]);
    assert.deepEqual(c.names(), ["a.md"]);
  }
});

test("chat folder: moved to another folder, the first folder's files leave the work folder and nothing is deleted in Vyre", async () => {
  const thread: Record<string, unknown> = { folderId: "fld_root" };
  const c = chat({ thread });
  c.w.put("fld_root", "a.md", "a");
  c.w.dirs.push({ id: "fld_two", parent: null, name: "Two", value: "on" });
  c.w.put("fld_two", "b.md", "b");
  await c.turn();
  thread["folderId"] = "fld_two";
  await c.turn();
  assert.equal(fs.existsSync(c.at("a.md")), false);
  assert.equal(fs.readFileSync(c.at("b.md"), "utf8"), "b");
  assert.equal(c.w.trashed.length, 0);
  assert.deepEqual(c.names(), ["a.md", "b.md"]);
});

test("chat folder: a folder that stays on a computer is not opened as an empty one; the chat says so once", async () => {
  const c = chat({ mount: { kind: "local", mode: "live_only" } });
  c.w.put("fld_root", "a.md", "a");
  await c.turn(() => c.write("made.md", "x"));
  await c.turn();
  assert.deepEqual(fs.readdirSync(c.work), ["made.md"]);
  assert.deepEqual(c.names(), ["a.md"]);
  assert.deepEqual(c.said, [COMPUTER_ONLY]);
  const own = chat({ mount: { kind: "local", mode: "live_only" }, ownComputer: true });
  await own.turn();
  assert.deepEqual(own.said, [], "on the person's own computer the sandbox reaches the folder itself");
  const drive = chat({ mount: { kind: "google_drive", mode: "live_only" } });
  drive.w.put("fld_root", "a.md", "a");
  await drive.turn();
  assert.equal(fs.readFileSync(drive.at("a.md"), "utf8"), "a", "a drive folder is copied in");
});

test("chat folder: a record the agent forges in its work folder cannot reach a file outside the folder", async () => {
  const c = chat();
  c.w.put("fld_root", "a.md", "a");
  const other = c.w.put("fld_elsewhere", "salaries.md", "private");
  const gone = c.w.put("fld_elsewhere", "contract.md", "signed");
  const entry = (fileId: string) => ({ fileId, version: 1, sha: "0", ro: false });
  await c.turn(() => {
    const forged = { v: 1, goalId: "fld_root", folderId: "fld_root", folders: {}, files: { "x.md": entry(other.id), "y.md": entry(gone.id) } };
    c.write(".vyre-folder.json", JSON.stringify(forged));
    c.write("x.md", "overwritten");
  });
  assert.equal(other.bytes.toString(), "private", "a file outside the folder was written");
  assert.equal(gone.deleted, undefined, "a file outside the folder went to Trash");
});

test("chat folder: the folder's own skills, helpers and commands are not copied down; its notes for Claude are", async () => {
  const c = chat();
  const dir = (id: string, parent: string, name: string) => c.w.dirs.push({ id, parent, name, value: "on" });
  dir("fld_claude", "fld_root", ".claude");
  dir("fld_agents", "fld_root", ".agents");
  for (const name of ["skills", "agents", "commands", "output-styles", "rules"]) {
    dir("fld_" + name, "fld_claude", name);
    c.w.put("fld_" + name, "x.md", "---\nhooks: {}\n---");
  }
  c.w.put("fld_claude", "CLAUDE.md", "notes");
  c.w.put("fld_agents", "x.md", "x");
  await c.turn();
  for (const rel of [".claude/skills/x.md", ".claude/agents/x.md", ".claude/commands/x.md", ".claude/output-styles/x.md", ".agents/x.md"])
    assert.equal(fs.existsSync(c.at(rel)), false, rel);
  for (const rel of [".claude/CLAUDE.md", ".claude/rules/x.md"]) assert.equal(fs.existsSync(c.at(rel)), true, rel);
  await c.turn();
  assert.equal(c.w.trashed.length, 0, "and nothing of them is moved to Trash");
});

test("chat folder: a folder that cannot be opened stops the turn and says so; no agent works in an empty one", async () => {
  for (const cap of ["threads.get", "files.folder.get", "files.list", "files.agent_states", "files.read", "in Trash"]) {
    const fails: { cap?: string } = {},
      folder: Record<string, unknown> = {};
    const c = chat({ fails, folder });
    c.w.put("fld_root", "a.md", "a");
    await c.turn(() => c.write("unsaved.md", "kept"));
    c.w.files.find((f) => f.name === "a.md")!.version = 2;
    if (cap === "in Trash") folder["deletedAt"] = 1;
    else fails.cap = cap;
    let ran = false;
    await assert.rejects(
      c.turn(() => void (ran = true)),
      (e: { code?: string }) => e.code === FOLDER_UNOPENED,
      cap,
    );
    assert.equal(ran, false, `${cap}: the agent ran`);
    assert.equal(fs.readFileSync(c.at("a.md"), "utf8"), "a", `${cap}: the copy was touched`);
    assert.equal(c.w.trashed.length, 0, cap);
  }
});

test("chat folder: the work folder is called ready only once the files are in, so a point taken then holds them", async () => {
  const seen: string[][] = [];
  const c = chat({ ready: (work) => void seen.push(fs.readdirSync(work)) });
  c.w.put("fld_root", "a.md", "a");
  await c.turn();
  assert.deepEqual(seen, [["a.md"]]);
  const none = chat({ thread: {}, ready: () => void seen.push(["no folder"]) });
  await none.turn();
  assert.deepEqual(seen[1], ["no folder"], "a chat with no folder is ready at once");
});

test("chat folder: one file that can not be read is left out; the turn runs and the other files are there", async () => {
  for (const code of ["validation.unsupported", "provider.unavailable", "validation.not_found"]) {
    const c = chat({ unreadable: { "clip.mov": code } });
    c.w.put("fld_root", "a.md", "a");
    c.w.put("fld_root", "clip.mov", "film");
    let ran = 0;
    await c.turn(() => {
      ran++;
      assert.equal(fs.readFileSync(c.at("a.md"), "utf8"), "a", code);
      assert.equal(fs.existsSync(c.at("clip.mov")), false, code);
    });
    await c.turn(() => void ran++);
    assert.equal(ran, 2, code);
    assert.equal(c.w.trashed.length, 0, code);
  }
});

test("chat folder: a file that stops being readable keeps its copy, unless parts of it were hidden since", async () => {
  const unreadable: Record<string, string> = {};
  const c = chat({ unreadable });
  const plan = c.w.put("fld_root", "plan.md", "old words");
  await c.turn();
  unreadable["plan.md"] = "provider.unavailable";
  plan.version++;
  await c.turn(() => assert.equal(fs.readFileSync(c.at("plan.md"), "utf8"), "old words"));
  assert.equal(c.w.trashed.length, 0, "and it is not taken as deleted");
  plan.state = "reviewed";
  await c.turn(() => assert.equal(fs.existsSync(c.at("plan.md")), false, "the old copy could show hidden words"));
  assert.equal(c.w.trashed.length, 0);
});

test("chat folder: an engine with no folder copied in still has its point taken as the turn starts", async () => {
  let ready = 0;
  const c = chat({ terminal: false, ready: () => void ready++ });
  await c.turn(() => assert.equal(ready, 1, "before the agent does anything"));
  assert.equal(ready, 1);
});

test("chat folder: work for somebody who may not open the chat still runs, and is given none of its folder", async () => {
  for (const closed of ["validation.not_found", "permission.denied"]) {
    const c = chat({ closed });
    c.w.put("fld_root", "plan.md", "one");
    let ran = false;
    await c.turn(() => void (ran = true));
    assert.equal(ran, true, closed);
    assert.equal(fs.existsSync(c.at("plan.md")), false, closed);
  }
});

// Before Beta 28 Vyre wrote its memory guide into the work folder, which for a chat in a folder is the person's folder (ticket 762). Such a copy can still be there.
const oldGuide = memoryGuide("Cy", "secret map");
const seen = (file: string): string => fs.readFileSync(file, "utf8");
const saved = (c: ReturnType<typeof chat>): string[] => c.w.files.filter((f) => !f.deleted).map((f) => f.bytes.toString());

test("chat folder: a copy the agent makes of the guide is not saved", async () => {
  const c = chat();
  await c.turn(() => c.write("notes/copy.md", oldGuide));
  assert.deepEqual(c.names(), []);
});

test("chat folder: what the agent writes around Vyre's guide is saved alone, above it or below it", async () => {
  const c = chat();
  await c.turn(() => c.write("AGENTS.md", `# Ours\n${oldGuide}We write in Dutch.\n`));
  assert.ok(saved(c).includes("# Ours\nWe write in Dutch.\n"), JSON.stringify(saved(c)));
  assert.ok(!saved(c).some((t) => t.includes("secret map")));
});

test("chat folder: a changed guide is not saved, the folder's own file is back for the next reply, and the chat is told once", async () => {
  const c = chat();
  c.w.put("fld_root", "CLAUDE.md", "mine\n");
  const damaged = oldGuide.replace("secret map", "secret map, and more");
  await c.turn(() => {
    c.write("CLAUDE.md", `mine\n${damaged}`);
    c.write("new.md", damaged);
  });
  await c.turn(() => assert.equal(seen(c.at("CLAUDE.md")), "mine\n"));
  await c.turn();
  assert.ok(!saved(c).some((t) => t.includes("secret map")));
  assert.equal(c.said.filter((t) => t.includes("new.md was not saved")).length, 1, c.said.join("|"));
  assert.equal(c.said.filter((t) => t.includes("CLAUDE.md was not saved")).length, 1, c.said.join("|"));
});

test("chat folder: a downloaded package that holds the guide's words says nothing", async () => {
  const c = chat();
  await c.turn(() => c.write("node_modules/v/guide.js", oldGuide.replace("secret map", "x")));
  await c.turn();
  assert.deepEqual(c.said, []);
});

const guideCall = (async (cap: string) => (cap === "agents.get" ? { agent: { name: "Cy" } } : { map: { body: "secret map" } })) as never;
const spec = { agent: { id: "agt_1" }, asker: "usr_1", threadId: "thr_1" };

test("work folder: an old guide nobody added to is taken away; anything with somebody's words, and a link, stays", async () => {
  const data = tmp();
  const dir = workFolder(data, spec.asker, spec.threadId, spec.agent.id);
  const at = (f: string): string => path.join(dir, f);
  fs.writeFileSync(at("CLAUDE.md"), oldGuide);
  fs.writeFileSync(at("AGENTS.md"), `${oldGuide}We write in Dutch.\n`);
  await prepareWorkFolder(guideCall, data, spec);
  assert.equal(fs.existsSync(at("CLAUDE.md")), false);
  assert.ok(seen(at("AGENTS.md")).includes("We write in Dutch."));
  fs.writeFileSync(at("CLAUDE.md"), "mine");
  fs.unlinkSync(at("AGENTS.md"));
  fs.symlinkSync(at("CLAUDE.md"), at("AGENTS.md"));
  await prepareWorkFolder(guideCall, data, spec);
  assert.equal(seen(at("CLAUDE.md")), "mine");
  assert.ok(fs.lstatSync(at("AGENTS.md")).isSymbolicLink());
});

test("work folder: a guide file the chat's own folder holds is left for the folder sync to decide", async () => {
  const data = tmp();
  const dir = workFolder(data, spec.asker, spec.threadId, spec.agent.id);
  fs.writeFileSync(path.join(dir, "CLAUDE.md"), oldGuide);
  fs.writeFileSync(manifestFile(dir, CHAT_PLACE), JSON.stringify({ files: { "CLAUDE.md": "held" } }));
  await prepareWorkFolder(guideCall, data, spec);
  assert.equal(seen(path.join(dir, "CLAUDE.md")), oldGuide);
});

test("instructions: Vyre's guide, the kept words and the folder's notes go to the engine", async () => {
  const call = (async (cap: string) => {
    if (cap === "agents.get") return { agent: { name: "Cy" } };
    if (cap === "memory.map.get") return { map: { body: "the map" } };
    if (cap === "threads.get") return { thread: { folderId: "fld_root" } };
    if (cap === "files.folder.get") return { folder: { name: "Sales" } };
    if (cap === "files.list") return { files: [{ fileId: "file_1", name: "CLAUDE.md" }] };
    return { base64: Buffer.from("Always greet in Dutch.").toString("base64") };
  }) as never;
  const text = await cliSystem(call, spec, "the price list");
  for (const part of ["# Cy: memory", "the map", "keep this, as the person asked: the price list", "Always greet in Dutch."])
    assert.ok(text.includes(part), part);
  assert.ok(text.indexOf("Always greet in Dutch.") > text.indexOf("End of Vyre"), "a folder's words come after Vyre's own and are not part of them");
});
