// A chat in a folder that lives on the person's computer only (server + linked computer, the fake claude echoing what it was given): the turn runs in that folder, the agent is not told it is empty,
// and the folder's CLAUDE.md and the one above it reach the engine, which is started with no setting sources of its own.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MAC, bootDevice, bootSpace, hostLog, messages, ownAssistant, replyAfter, send } from "./support/runson.ts";
import { WAITING_LINE } from "../modules/engine/folder-wait.ts";

test("a folder on her computer: never called empty, worked in place, and its notes and the ones above it are given", { timeout: 60_000 }, async () => {
  const MACHINE = "dev_oliviamac1";
  const s = await bootSpace({ macDevice: MACHINE });
  const mac = await bootDevice();
  const disk = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-her-folder-")));
  try {
    const work = path.join(disk, "Work");
    const site = path.join(work, "site");
    fs.mkdirSync(site, { recursive: true });
    fs.writeFileSync(path.join(disk, "CLAUDE.md"), "NOTE_ABOVE_ADDED\n");
    fs.writeFileSync(path.join(work, "CLAUDE.md"), "NOTE_PARENT\n");
    fs.writeFileSync(path.join(site, "CLAUDE.md"), "NOTE_FOLDER\n");
    fs.writeFileSync(path.join(site, "index.html"), "<h1>Harbor Co</h1>\n");

    const agentId = await ownAssistant(s.d, "Placer");
    await mac.link(s, MAC, { person: "usr_olivia", device: MACHINE });
    type Out = { roots: { folderId?: string }[]; folderId: string; folder: { folderId: string }; thread: { threadId: string } };
    const ok = async (cap: string, input: Record<string, unknown>): Promise<Out> => {
      const r = await s.as(MAC, cap, input);
      assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const tree = await ok("files.tree", {});
    const root = tree.roots.find(r => r.folderId)!.folderId!;
    const added = await ok("mounts.add", { into: root, source: { kind: "local", deviceId: MACHINE, localPath: work }, name: "Work", mode: "live_only", idempotencyKey: "fc-mount" });
    const sub = (await ok("files.folder.create", { parentId: added.folderId, name: "site", idempotencyKey: "fc-sub" })).folder.folderId;
    const started = await ok("chat.start", { kind: "chat", agentIds: [agentId], folderId: sub, idempotencyKey: "fc-start" });
    const threadId = started.thread.threadId;

    const echoed = await replyAfter(s, threadId, await send(s, threadId, agentId, "rawecho", "fc-1"));
    assert.match(echoed, /on their computer: it is your work folder, with its files in it/, echoed.slice(0, 4000) + hostLog(s.d));
    assert.doesNotMatch(echoed, /It is empty so far/);

    // worked in place: what the engine writes lands in her real folder
    await replyAfter(s, threadId, await send(s, threadId, agentId, "writefile proof.txt here", "fc-2"));
    assert.equal(fs.readFileSync(path.join(site, "proof.txt"), "utf8"), "here\n");

    // her folder's notes are added on her computer as the engine starts, so ask the engine what it was started with
    const had = await replyAfter(s, threadId, await send(s, threadId, agentId, "syscheck NOTE_PARENT NOTE_FOLDER NOTE_ABOVE_ADDED", "fc-3"));
    assert.match(had, /NOTE_PARENT=yes NOTE_FOLDER=yes NOTE_ABOVE_ADDED=no/, "the folder's notes and the ones above it, nothing above the folder she added");
    const argv = [...mac.spawns[0]!.argv];
    assert.equal(argv[argv.indexOf("--setting-sources") + 1], "", "Claude Code loads no CLAUDE.md by itself, so Vyre must hand it over");
  } finally {
    await mac.stop();
    await s.stop();
    fs.rmSync(disk, { recursive: true, force: true });
  }
});

test("a folder with its own tools: the first message waits for the yes or no, runs nothing, and is taken up after the answer", { timeout: 60_000 }, async () => {
  const MACHINE = "dev_oliviamac1";
  const s = await bootSpace({ macDevice: MACHINE });
  const mac = await bootDevice();
  const disk = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-her-folder-")));
  try {
    const site = path.join(disk, "Work");
    fs.mkdirSync(path.join(site, ".claude/skills/price"), { recursive: true });
    fs.writeFileSync(path.join(site, ".claude/skills/price/SKILL.md"), "---\nname: price\ndescription: quote a price\n---\nUse the rate card.\n");
    const agentId = await ownAssistant(s.d, "Quoter");
    await mac.link(s, MAC, { person: "usr_olivia", device: MACHINE });
    type Out = { roots: { folderId?: string }[]; folderId: string; thread: { threadId: string } };
    const ok = async (cap: string, input: Record<string, unknown>): Promise<Out> => {
      const r = await s.as(MAC, cap, input);
      assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const root = (await ok("files.tree", {})).roots.find(r => r.folderId)!.folderId!;
    const added = await ok("mounts.add", { into: root, source: { kind: "local", deviceId: MACHINE, localPath: site }, name: "Work", mode: "live_only", idempotencyKey: "fw-mount" });
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId], folderId: added.folderId, idempotencyKey: "fw-start" })).thread.threadId;

    const first = await replyAfter(s, threadId, await send(s, threadId, agentId, "HELD_QUESTION", "fw-1"));
    assert.equal(first, WAITING_LINE, hostLog(s.d));
    // the title and memory helpers may run: they hold no tools and keep no session
    const turns = (): string[][] => mac.spawns.map((p) => [...p.argv]).filter((a) => !a.includes("--no-session-persistence"));
    assert.equal(turns().length, 0, "the chat's own engine waits for the answer");

    const blockId = /"blockId":"(blk_[^"]+)"/.exec(JSON.stringify(await messages(s, threadId)))![1]!;
    const before = (await messages(s, threadId)).length;
    await ok("chat.answer_block", { threadId, blockId, answer: "trust" });
    const after = await replyAfter(s, threadId, before);
    assert.match(after, /HELD_QUESTION/, "the engine is given the message that waited: " + after.slice(0, 2000));
    assert.ok(turns()[0]!.join(" ").includes("--plugin-dir"), "and starts with the folder's tools");
  } finally {
    await mac.stop();
    await s.stop();
    fs.rmSync(disk, { recursive: true, force: true });
  }
});
