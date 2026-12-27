// Skills on a move: what is shown in the last look is what goes, and nothing else does.
import test from "node:test";
import assert from "node:assert/strict";
import { bring, goOnBringing, type ChatFinder } from "./bring.ts";
import { folderBringer } from "./bring-folders.ts";
import { lastLook } from "./last-look.ts";
import { computer, withFolders, src } from "./bring-computer.ts";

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
