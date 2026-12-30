// Old chats keep coming after the page or the app closed: from where they were, and only the ones the person chose.
import test from "node:test";
import assert from "node:assert/strict";
import { bring, goOnBringing, type ChatFinder } from "./bring.ts";
import { folderBringer, foldersToBring } from "./bring-folders.ts";
import { lastLook } from "./last-look.ts";
import { all, computer, withFolders } from "./bring-computer.ts";
import { clearLeft, leftNotes, watch } from "../coming.ts";

test("the page closed half way: the next start brings the rest, and not the app that was left out", async () => {
  const c = computer();
  c.line.closeAfter = 2;
  assert.deepEqual(await bring(c.finder, c.call, c.chosen), { brought: 2, failed: 4 });
  c.line.open = true;
  c.line.closeAfter = Infinity;
  await goOnBringing(c.finder, c.call);
  assert.deepEqual([...new Set(c.sent)], ["claude:5", "claude:4", "claude:3", "claude:2", "claude:1", "claude:0"]);
  c.line.looks = 0;
  assert.equal(await goOnBringing(c.finder, c.call), null);
  assert.equal(c.line.looks, 0, "all are in: the computer is not searched again");
});

test("closed before the first one was in: all of them come at the next start", async () => {
  const c = computer();
  c.line.open = false;
  await bring(c.finder, c.call, c.chosen);
  c.line.open = true;
  assert.deepEqual(await goOnBringing(c.finder, c.call), { brought: 6, failed: 0 });
});

test("nobody pressed: nothing is looked for", async () => {
  const c = computer();
  assert.equal(await goOnBringing(c.finder, c.call), null);
  assert.equal(c.line.looks, 0);
});

test("a chat that is refused every time is given up after a few starts", async () => {
  const c = computer();
  c.line.refuses = "claude:0";
  await bring(c.finder, c.call, c.chosen);
  for (let i = 0; i < 6; i++) await goOnBringing(c.finder, c.call);
  assert.equal(c.line.looks, 3);
});

test("the search fails at a start: nothing is raised, and the start after it brings them", async () => {
  const c = computer();
  c.line.open = false;
  await bring(c.finder, c.call, c.chosen);
  c.line.open = true;
  c.line.blind = true;
  assert.equal(await goOnBringing(c.finder, c.call), null);
  c.line.blind = false;
  assert.deepEqual(await goOnBringing(c.finder, c.call), { brought: 6, failed: 0 });
});

test("a chat too large for one request comes in parts: every message once and in order, and no part over what the server takes", async () => {
  const c = computer();
  const messages = Array.from({ length: 40 }, (_, i) => ({ sourceMessageId: `m${i}`, role: "user", text: `${i} ${"é".repeat(150_000)}`, at: i }));
  const parts: { bytes: number; key: string; ids: string[] }[] = [];
  const finder = { ...c.finder, preview: async (s: { sessionId: string }) => ({ sourceSessionId: s.sessionId, title: "Long", startedAt: 0, messages }) } as unknown as ChatFinder;
  const call = async (_cap: string, input: unknown) => {
    const i = input as { idempotencyKey: string; sessions: { title: string; messages: { sourceMessageId: string }[] }[] };
    assert.equal(i.sessions[0]!.title, "Long");
    parts.push({ bytes: Buffer.byteLength(JSON.stringify(input)), key: i.idempotencyKey, ids: i.sessions[0]!.messages.map((m) => m.sourceMessageId) });
    return {};
  };
  assert.deepEqual(await bring(finder, call, [all[0]] as never), { brought: 1, failed: 0 });
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.bytes < 5 * 1024 * 1024), String(parts.map((p) => p.bytes)));
  assert.equal(new Set(parts.map((p) => p.key)).size, parts.length, "one key for two parts would answer the second with the first");
  assert.deepEqual(parts.flatMap((p) => p.ids), messages.map((m) => m.sourceMessageId));
});

// a Mac with one project folder (chats 5, 3 and 1), one folder that is no project (chat 4), and what the person uses everywhere

test("a line left out stays here, and a file that changed after the look does too, also when the app was closed in between", async () => {
  const c = computer();
  const w = withFolders(c);
  w.texts["CLAUDE.md"] = "Be short.\nThe door code is 4411.\nBe kind.";
  const seen = await w.look();
  seen.press("0.1");
  seen.press("2.1"); // the third file: the project has two, then what is used everywhere
  seen.press("2.2");
  seen.press("2.2");
  c.line.open = false;
  await bring(w.finder, w.call, c.chosen, seen.looked());
  assert.deepEqual(w.folders.map((f) => f.items[0]!.text), ["Be short.\nBe kind."], "the everywhere group; the project waits for its first chat");
  w.texts["tone.md"] = "words nobody saw";
  c.line.open = true;
  await goOnBringing(w.finder, w.call);
  assert.deepEqual(w.folders.at(-1)!.items, [{ kind: "instructions", name: "CLAUDE.md", text: "Be short.\nBe kind." }]);
  assert.doesNotMatch(JSON.stringify(w.folders), /4411|nobody saw/);
});

test("what the device keeps after the look has no words and no names of the files in it", async () => {
  const c = computer();
  const w = withFolders(c);
  c.line.open = false;
  await bring(w.finder, w.call, c.chosen, (await w.look()).looked());
  const kept = w.finder.keep!()!.getItem("vyre.chats")!;
  assert.match(kept, /looked/);
  assert.doesNotMatch(kept, /CLAUDE|tone|words/);
});

test("one file that can not be read is counted, and the others come", async () => {
  const c = computer();
  const w = withFolders(c);
  const read = w.finder.folders!.read;
  w.finder.folders!.read = async (i) => { if (i.name === "tone.md") throw new Error("no"); return read(i); };
  const seen = await w.look();
  assert.match(seen.html(), /One file could not be read and stays here\./);
  await bring(w.finder, w.call, c.chosen, seen.looked());
  assert.deepEqual(w.folders.map((f) => f.items.map((i) => i.name)), [["CLAUDE.md"], ["CLAUDE.md"]]);
});

test("what is used everywhere goes first with no repo, then each project folder once, and no skills", async () => {
  const c = computer();
  const w = withFolders(c);
  assert.deepEqual(await bring(w.finder, w.call, c.chosen, (await w.look()).looked()), { brought: 6, failed: 0 });
  assert.deepEqual(w.folders.map((f) => ({ repo: f.repo, items: f.items })), [{ repo: undefined, items: [{ kind: "instructions", name: "CLAUDE.md", text: "words of CLAUDE.md" }] }, { repo: { root: "/w/site" }, items: [
    { kind: "instructions", name: "CLAUDE.md", text: "words of CLAUDE.md" },
    { kind: "memory", name: "tone.md", text: "words of tone.md" },
  ] }]);
});

test("the person left the folders where they are: they stay where they are, also at the next start", async () => {
  const c = computer();
  const w = withFolders(c);
  c.line.closeAfter = 1;
  await bring(w.finder, w.call, c.chosen);
  c.line.open = true;
  c.line.closeAfter = Infinity;
  await goOnBringing(w.finder, w.call);
  assert.equal(w.folders.length, 0);
});

test("a folder that is refused stops no chat, is tried once more at the end, and not for ever", async () => {
  const c = computer();
  const w = withFolders(c, () => { throw new Error("its project is in the trash"); });
  assert.deepEqual(await bring(w.finder, w.call, c.chosen, (await w.look()).looked()), { brought: 6, failed: 0 });
  assert.deepEqual(w.folders.map((f) => !!f.repo), [false, true, true, false]);
  for (let i = 0; i < 4; i++) await goOnBringing(w.finder, w.call);
  assert.equal(w.finder.keep!()!.getItem("vyre.chats"), "null");
});

test("instructions that did not get through come at the end, or at the next start, and the chats do not wait for them", async () => {
  const c = computer();
  let down = 1;
  const w = withFolders(c, () => { if (down-- > 0) throw new Error("no line"); return {}; });
  const looked = (await w.look()).looked();
  await bring(w.finder, w.call, c.chosen, looked);
  assert.deepEqual(w.folders.map((f) => !!f.repo), [false, true, false], "one blink: what is used everywhere goes again after the chats");
  assert.equal(w.finder.keep!()!.getItem("vyre.chats"), "null");

  w.folders.length = 0;
  down = 4; // both, twice
  assert.deepEqual(await bring(w.finder, w.call, c.chosen, looked), { brought: 6, failed: 0 });
  assert.notEqual(w.finder.keep!()!.getItem("vyre.chats"), "null", "the note stays");
  w.folders.length = 0;
  await goOnBringing(w.finder, w.call);
  assert.deepEqual(w.folders.map((f) => f.items.length).sort(), [1, 2], "both are in after the next start");
  assert.equal(w.finder.keep!()!.getItem("vyre.chats"), "null");
});

test("instructions that wait for a license code are kept however often the app opens, and come once there is one", async () => {
  const c = computer();
  let licensed = false;
  const w = withFolders(c, () => ({}));
  const call = async (cap: string, input: unknown) => {
    if (cap === "sessions.import_folder" && !licensed && (input as { repo?: unknown }).repo) throw Object.assign(new Error("no license"), { code: "permission.license_required" });
    return w.call(cap, input);
  };
  await bring(w.finder, call, c.chosen, (await w.look()).looked());
  for (let i = 0; i < 5; i++) await goOnBringing(w.finder, call);
  assert.equal(c.sent.length, 6, "the chats are not sent again while they wait");
  licensed = true;
  w.folders.length = 0;
  await goOnBringing(w.finder, call);
  assert.deepEqual(w.folders.filter((f) => f.repo).map((f) => f.items.length), [2], "the project folder's instructions and memory");
  assert.equal(w.finder.keep!()!.getItem("vyre.chats"), "null");
});

test("a folder Vyre makes no project of is not offered, and a real one beside it is", async () => {
  const items = [{ key: "k", kind: "instructions", name: "CLAUDE.md", bytes: 5 }];
  const at = (path: string) => ({ key: `folder:${path}`, kind: "project", chats: [], items });
  const find = async () => ["/Users/maya/Documents", "/Users/maya/Desktop", "/Users/maya", "/private/tmp/x", "/Users/maya/Documents/shop"].map(at);
  assert.deepEqual((await foldersToBring({ folders: { find } as never })).map((f) => f.key), ["folder:/Users/maya/Documents/shop"]);
});

// the skills of a Mac: two used everywhere, one of a project folder
test("a file that stands very deep comes with a shorter name, and holds back none of the others", async () => {
  const deep = (account: string) => ({ key: account, kind: "instructions", name: `${"deep/".repeat(70)}style.md`, account });
  const you = { key: "you", kind: "you", name: "you", chats: [], items: [deep("~/.claude"), deep("~/.claude-work")] };
  const finder = { now: () => 5, folders: { find: async () => [you], read: async (i: { key: string }) => [{ path: "style.md", text: `words of ${i.key}`, cut: false }] } } as never;
  const seen = (await lastLook(finder, [you] as never)).looked();
  const names: string[] = [];
  const bringer = await folderBringer(finder, async (_cap, input) => { names.push(...(input as { items: { name: string }[] }).items.map((i) => i.name)); return {}; }, seen);
  await bringer.rest();
  assert.equal(names.length, 2);
  assert.ok(names.every((n) => n.length <= 300), "the server refuses a longer one, and everything sent with it");
  assert.match(names[0]!, /deep\/style\.md$/);
  assert.match(names[1]!, /deep\/style \(~\/\.claude-work\)\.md$/);
});

test("the line drops for a moment and comes back: the chats sent in the gap still come", async () => {
  const c = computer();
  let n = 0;
  const call = async (cap: string, input: unknown) => {
    n++;
    if (n === 3 || n === 4) throw new Error("no line");
    return c.call(cap, input);
  };
  assert.deepEqual(await bring(c.finder, call, c.chosen), { brought: 6, failed: 0 });
  assert.deepEqual([...new Set(c.sent)].sort(), ["claude:0", "claude:1", "claude:2", "claude:3", "claude:4", "claude:5"]);
});

test("a chat that did not get through stays noted, also when a later one did", async () => {
  const c = computer();
  c.line.refuses = "claude:3";
  assert.deepEqual(await bring(c.finder, c.call, c.chosen), { brought: 5, failed: 1 });
  c.line.refuses = "";
  c.sent.length = 0;
  await goOnBringing(c.finder, c.call);
  assert.ok(c.sent.includes("claude:3"));
});

test("the line is down longer and the app stays open: the chats come when it is back", async () => {
  const c = computer();
  const waits: number[] = [];
  const kept = c.finder.keep!()!;
  c.finder.pause = async (ms) => { waits.push(ms); if (ms >= 60_000) c.line.open = true; };
  c.line.open = false;
  await bring(c.finder, c.call, c.chosen);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(waits, [0, 10_000, 60_000]);
  assert.equal(c.sent.length, 6);
  assert.equal(kept.getItem("vyre.chats"), "null");
});

test("a chat that could not be read whole says which part stayed behind, by its name", async () => {
  const c = computer();
  const source = { ...all[0]!, title: "Deploy work" };
  const finder = { ...c.finder, preview: async (s: { sessionId: string }) => ({ sourceSessionId: s.sessionId, title: "Deploy work", startedAt: 0, messages: [{ sourceMessageId: "m", role: "user", text: "hi", at: 1 }], leftOut: [{ reason: "oldest", to: "2026-12-03T09:00:00.000Z" }] }) } as unknown as ChatFinder;
  clearLeft();
  await bring(finder, c.call, [source] as never);
  assert.deepEqual(leftNotes(), ["Deploy work: Older messages up to 3 Dec 2026 did not come in."]);
});

test("Try again does not forget which chat came in cut", async () => {
  const c = computer();
  c.line.refuses = "claude:0";
  const finder = { ...c.finder, preview: async (s: Parameters<ChatFinder["preview"]>[0]) => ({ ...(await c.finder.preview(s)), ...(s.sessionKey === "claude:1" ? { leftOut: [{ reason: "oldest" as const }] } : {}) }) };
  clearLeft();
  let again = (): void => {};
  let ended = 0;
  const stop = watch((v) => { if (v?.state === "ended") { again = v.again; ended++; } });
  await bring(finder, c.call, c.chosen);
  await new Promise((r) => setImmediate(r));
  assert.equal(leftNotes().length, 1);
  c.line.refuses = "";
  again();
  for (let i = 0; i < 100 && ended < 2; i++) await new Promise((r) => setImmediate(r));
  stop();
  assert.equal(ended >= 2, true);
  assert.equal(leftNotes().length, 1, "the cut chat is still named");
});
