// Old chats keep coming after the page or the app closed: from where they were, and only the ones the person chose.
import test from "node:test";
import assert from "node:assert/strict";
import { bring, goOnBringing, type ChatFinder } from "./bring.ts";
import { folderBringer, foldersToBring } from "./bring-folders.ts";
import { lastLook } from "./last-look.ts";

const src = (provider: string, i: number) => ({ provider, sessionId: `s${i}`, sessionKey: `${provider}:${i}`, updatedAt: String(1_700_000_000_000 + i * 60_000) });
const all = [...Array.from({ length: 6 }, (_, i) => src("claude", i)), src("codex", 9)];

function computer(sources = all) {
  const kept = new Map<string, string>();
  const sent: string[] = [];
  const line = { open: true, looks: 0, blind: false, refuses: "", closeAfter: Infinity };
  const finder = {
    now: () => 1_800_000_000_000,
    keep: () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }),
    discover: async () => { line.looks++; if (line.blind) throw new Error("no folder"); return sources; },
    preview: async (s: { sessionId: string }) => ({ sourceSessionId: s.sessionId, startedAt: 1, messages: [{ sourceMessageId: "m", role: "user", text: "hello", at: 1 }] }),
  } as unknown as ChatFinder;
  const call = async (_cap: string, input: unknown) => {
    const key = (input as { sourceKey: string }).sourceKey;
    if (!line.open || key === line.refuses) throw new Error("no line");
    sent.push(key);
    if (sent.length >= line.closeAfter) line.open = false;
    return {};
  };
  return { finder, call, sent, line, chosen: sources.filter((s) => s.provider === "claude") as never };
}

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

// a Mac with one project folder (chats 5, 3 and 1), one folder that is no project (chat 4), and what the person uses everywhere
function withFolders(c: ReturnType<typeof computer>, answer: () => unknown = () => ({})) {
  const item = (kind: string, name: string) => ({ key: name, kind, name, bytes: 5 });
  const found = [
    { key: "a", kind: "project", chats: ["claude:5", "claude:3", "claude:1"], items: [item("memory", "tone.md"), item("skill", "ship"), item("instructions", "CLAUDE.md")] },
    { key: "b", kind: "project", chats: ["claude:4"], items: [item("skill", "draw")] },
    { key: "you", kind: "you", chats: ["claude:2"], items: [item("instructions", "CLAUDE.md")] },
  ];
  const folders: { repo: unknown; consent: { previewedAt: number; confirmedAt: number }; items: { kind: string; name: string; text: string }[] }[] = [];
  const texts: Record<string, string> = {};
  const finder = {
    ...c.finder,
    folders: { find: async () => found, read: async (i: { name: string }) => [{ path: i.name, text: texts[i.name] ?? `words of ${i.name}`, cut: false }] },
    preview: async (s: { sessionId: string }) => ({ ...(await c.finder.preview(s as never)), repo: { root: "/w/site" } }),
  } as unknown as ChatFinder;
  const call = async (cap: string, input: unknown) => {
    if (cap !== "sessions.import_folder") return c.call(cap, input);
    folders.push(input as (typeof folders)[number]);
    return answer();
  };
  return { finder, call, folders, texts, look: () => lastLook(finder, found as never) };
}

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

test("a folder Vyre makes no project of is not offered, and a real one beside it is", async () => {
  const items = [{ key: "k", kind: "instructions", name: "CLAUDE.md", bytes: 5 }];
  const at = (path: string) => ({ key: `folder:${path}`, kind: "project", chats: [], items });
  const find = async () => ["/Users/maya/Documents", "/Users/maya/Desktop", "/Users/maya", "/private/tmp/x", "/Users/maya/Documents/shop"].map(at);
  assert.deepEqual((await foldersToBring({ folders: { find } as never })).map((f) => f.key), ["folder:/Users/maya/Documents/shop"]);
});

// the skills of a Mac: two used everywhere, one of a project folder
function withSkills(c: ReturnType<typeof computer>) {
  const w = withFolders(c);
  const key = ["sk", "ant", "a".repeat(40)].join("-");
  const md = (name: string) => `---\nname: ${name}\ndescription: Ship the shop\n---\n\nStep one.\nThe door code is 4411.\nKey ${key}\n`;
  const files: Record<string, { path: string; text: string }[]> = {
    ship: [{ path: "SKILL.md", text: md("ship") }, { path: "scripts\\go.sh", text: "echo go" }, { path: ".mcp.json", text: "{}" }, { path: "tools/.env", text: "A=1" }],
    "Tone of voice": [{ path: "SKILL.md", text: "# Write short\n" }],
  };
  const skill = (name: string) => ({ key: name, kind: "skill", name, bytes: 5 });
  const found = [
    { key: "a", kind: "project", chats: ["claude:5"], items: [skill("of-the-folder")] },
    { key: "you", kind: "you", name: "you", chats: [], items: Object.keys(files).map(skill) },
  ];
  const finder = { ...w.finder, folders: { find: async () => found, read: async (i: { name: string }) => (files[i.name] ?? []).map((f) => ({ ...f, cut: false })) } } as unknown as ChatFinder;
  const added: { text: string; files: Record<string, string> }[] = [];
  const mine: { name: string; label?: string; projectId?: string }[] = [];
  const call = async (cap: string, input: unknown) => {
    if (cap === "skills.page") return { mine };
    if (cap !== "skills.mine.add") return w.call(cap, input);
    added.push(input as (typeof added)[number]);
    return {};
  };
  return { finder, call, added, mine, files, key, look: () => lastLook(finder, [found[1]!] as never) };
}
const named = (s: { text: string }) => /^name: (.*)$/m.exec(s.text)?.[1];

test("a skill is shown in the last look, and what goes is what was seen: no key, no hidden file, no line left out", async () => {
  const c = computer();
  const w = withSkills(c);
  const seen = await w.look();
  assert.match(seen.html(), /A skill you use everywhere, something was cut out/);
  assert.match(seen.html(), /ship\/scripts\/go\.sh/);
  assert.doesNotMatch(seen.html(), /mcp|\.env/);
  assert.ok(!seen.html().includes(w.key));
  seen.press("0.6"); // the line with the door code
  await bring(w.finder, w.call, c.chosen, seen.looked());
  assert.deepEqual(w.added.map((s) => [named(s), Object.keys(s.files)]), [["ship", ["scripts/go.sh"]], ["Tone-of-voice", []]]);
  assert.match(w.added[0]!.text, /Step one\./);
  assert.doesNotMatch(JSON.stringify(w.added), /4411/);
  assert.ok(!JSON.stringify(w.added).includes(w.key));
});

test("a skill that changed after the look stays here, and one already in Vyre under that name is left as it is", async () => {
  const c = computer();
  const w = withSkills(c);
  const looked = (await w.look()).looked();
  w.files["ship"]![0]!.text += "A line nobody saw.\n";
  w.mine.push({ name: "upload:Tone-of-voice", label: "Tone-of-voice (from upload)" });
  await bring(w.finder, w.call, c.chosen, looked);
  assert.deepEqual(w.added, []);
});

test("the person left the folders where they are: no skill leaves the computer", async () => {
  const c = computer();
  const w = withSkills(c);
  await bring(w.finder, w.call, c.chosen);
  assert.deepEqual(w.added, []);
});

test("no skill is half sent: one changed file keeps the whole skill here", async () => {
  const c = computer();
  const w = withSkills(c);
  const looked = (await w.look()).looked();
  w.files["ship"]![1]!.text = "echo something nobody saw";
  await bring(w.finder, w.call, c.chosen, looked);
  assert.deepEqual(w.added.map(named), ["Tone-of-voice"]);
});

test("a file made after the look stays here, and the skill that was seen still comes", async () => {
  const c = computer();
  const w = withSkills(c);
  const looked = (await w.look()).looked();
  w.files["ship"]!.push({ path: "new.md", text: "nobody saw this" });
  await bring(w.finder, w.call, c.chosen, looked);
  assert.deepEqual(w.added.map((s) => [named(s), Object.keys(s.files)]), [["ship", ["scripts/go.sh"]], ["Tone-of-voice", []]]);
});

test("a folder renamed after the look does not send its new name", async () => {
  const c = computer();
  const w = withSkills(c);
  const looked = (await w.look()).looked();
  w.files["layoffs-in-march"] = w.files["Tone of voice"]!;
  delete w.files["Tone of voice"];
  const found = await w.finder.folders!.find();
  found[1]!.items[1]!.name = "layoffs-in-march";
  await bring({ ...w.finder, folders: { ...w.finder.folders!, find: async () => found } }, w.call, c.chosen, looked);
  assert.doesNotMatch(JSON.stringify(w.added), /layoffs/);
});

test("a skill added after the look does not hold back the ones that were seen", async () => {
  const c = computer();
  const w = withSkills(c);
  const looked = (await w.look()).looked();
  const found = await w.finder.folders!.find();
  // the Mac app numbers the things of a folder, so a new one moves the others
  w.files["aaa"] = [{ path: "SKILL.md", text: "# New since the look\n" }];
  found[1]!.items.unshift({ key: "", kind: "skill", name: "aaa", bytes: 5 });
  found[1]!.items.forEach((item, n) => { item.key = `you|skill|${n}`; });
  await bring({ ...w.finder, folders: { ...w.finder.folders!, find: async () => found } }, w.call, c.chosen, looked);
  assert.deepEqual(w.added.map(named), ["ship", "Tone-of-voice"]);
});

test("nothing that draws nothing leaves, in the words or in a file name", async () => {
  const c = computer();
  const w = withSkills(c);
  w.files["ship"] = [{ path: "SKILL.md", text: "# Ship\u200B it\n" }, { path: "no\u200Btes\u202E.md", text: "hi" }];
  const seen = await w.look();
  await bring(w.finder, w.call, c.chosen, seen.looked());
  assert.deepEqual(Object.keys(w.added[0]!.files), ["notes.md"]);
  assert.doesNotMatch(JSON.stringify(w.added), /[\u200B\u202E]/);
});

test("a skill too big for Vyre is said to stay, and is not sent", async () => {
  const c = computer();
  const w = withSkills(c);
  w.files["ship"] = [{ path: "SKILL.md", text: "# Big\n" + "x".repeat(120_000) }];
  const seen = await w.look();
  assert.match(seen.html(), /ship is too big for a skill and stays here\./);
  await bring(w.finder, w.call, c.chosen, seen.looked());
  assert.deepEqual(w.added.map(named), ["Tone-of-voice"]);
});

test("a skill arrives in a browser, which has no Buffer", async () => {
  const c = computer();
  const w = withSkills(c);
  const looked = (await w.look()).looked();
  const kept = globalThis.Buffer;
  try {
    (globalThis as { Buffer?: unknown }).Buffer = undefined;
    await bring(w.finder, w.call, c.chosen, looked);
  } finally {
    globalThis.Buffer = kept;
  }
  assert.equal(w.added.length, 2);
});

test("a line left out of one of two equal files stays out of both", async () => {
  const c = computer();
  const w = withSkills(c);
  w.files["ship"] = w.files["Tone of voice"] = [{ path: "SKILL.md", text: "---\nname: same\n---\nThe door code is 4411.\n" }];
  const found = await w.finder.folders!.find();
  found[1]!.items.forEach((item) => { item.name = "same"; });
  const finder = { ...w.finder, folders: { read: async () => w.files["ship"]!.map((f) => ({ ...f, cut: false })), find: async () => found } } as unknown as ChatFinder;
  const seen = await lastLook(finder, [found[1]!] as never);
  seen.press("0.3");
  await bring(finder, w.call, c.chosen, seen.looked());
  assert.doesNotMatch(JSON.stringify(w.added), /4411/);
});

test("an account that was left out, or was never shown, stays out at the next start too", async () => {
  const at = (i: number, account?: string) => ({ ...src("claude", i), ...(account ? { account } : {}) });
  const usual = at(1, "~/.claude"), work = at(2, "~/.claude-work"), third = at(3, "~/.claude-third");
  for (const [chosen, comes] of [[[usual], ["claude:1"]], [[work], ["claude:2"]], [[at(1)], ["claude:1"]]] as const) {
    const c = computer([usual, work, third] as never);
    c.line.open = false;
    await bring(c.finder, c.call, chosen as never);
    c.line.open = true;
    await goOnBringing(c.finder, c.call);
    assert.deepEqual(c.sent, comes);
  }
});

test("two accounts have a skill of the same name: the first comes, and the page says the other stays", async () => {
  const skill = (key: string, account: string) => ({ key, kind: "skill", name: "letters", bytes: 5, account });
  const you = (texts: Record<string, string>) => lastLook({ now: () => 1, folders: { find: async () => [], read: async (i) => [{ path: "SKILL.md", text: texts[i.key]!, cut: false }] } }, [{ key: "you", kind: "you", name: "you", chats: [], items: [skill("a", "~/.claude"), skill("b", "~/.claude-work")] }] as never);
  const two = await you({ a: "Write kindly.", b: "Write formally." });
  assert.match(two.html(), /letters from ~\/\.claude-work stays here: another skill has that name\./);
  assert.doesNotMatch(two.html(), /formally/);
  assert.equal(two.looked().skills!.length, 1);
  const same = await you({ a: "Write kindly.", b: "Write kindly." });
  assert.doesNotMatch(same.html(), /stays here/);
  assert.equal(same.looked().skills!.length, 1);
});

test("a usual account with many files is left out: what was shown of the other one still comes", async () => {
  const memory = (n: number, account: string) => ({ key: `${account}${n}`, kind: "memory", name: `${n}.md`, account });
  const items = [...Array.from({ length: 300 }, (_, n) => memory(n, "~/.claude")), memory(0, "~/.claude-work")];
  const you = (of: typeof items) => ({ key: "you", kind: "you", name: "you", chats: [], items: of });
  const read = async (i: { key: string }) => [{ path: "x.md", text: `words of ${i.key}`, cut: false }];
  const finder = { now: () => 5, folders: { find: async () => [you(items)], read } } as never;
  const seen = (await lastLook(finder, [you(items.slice(300))] as never)).looked();
  const sent: { items: { text: string }[] }[] = [];
  const bringer = await folderBringer(finder, async (_cap, input) => { sent.push(input as never); return {}; }, seen);
  assert.equal(await bringer.rest(), true);
  assert.deepEqual(sent.map((s) => s.items.map((i) => i.text)), [["words of ~/.claude-work0"]]);
});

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
