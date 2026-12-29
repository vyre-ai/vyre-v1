// An agent saves closed words in a file in one chat. Another chat that never read the source shares that file, moves it, copies it or shares the folder it is in: Olivia is asked first there too, because the file remembers what its writer had read.
// Harmless files, and what a person shares with their own hand, bring no question. On a real server.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { company, key, tool } from "./closed-words-kit.ts";
import type { Company } from "./closed-words-kit.ts";
import { waitFor } from "./memory-live-kit.ts";

const LIMIT = { timeout: 100_000 };
const SECRET = "Walk away at 310k";
const WARNING = /something not everyone can open/;
interface Saved {
  folderId: string;
  fileId: string;
}
let c: Company;
let n = 0;

before(
  async () => {
    c = await company();
    // her lasting yes for giving access: without it every share asks, also for harmless words, and shows nothing about the file
    await c.olivia("gate.allow.set", { act: "authority", target: "*", agentId: c.agent, days: 30 });
  },
  { timeout: 300_000 },
);
after(() => c?.stop());

/** A new chat of Olivia where the agent acts by itself and asks only what it has to. */
const auto = async (): Promise<string> => {
  const threadId = await c.chat();
  await c.as("usr_olivia", "threads.set_mode", { threadId, mode: "auto" });
  return threadId;
};
/** A folder of Olivia that her agent may use. */
const folder = async (): Promise<string> => {
  const roots = (await c.as("usr_olivia", "files.tree", {})).roots as { key: string; folderId: string }[];
  const parentId = roots.find((r) => r.key === "personal")?.folderId;
  const { folderId } = (await c.olivia("files.folder.create", { parentId, name: `Folder ${++n}` })).folder;
  await c.olivia("access.share", { resource: { type: "folder", id: folderId }, subject: { kind: "agent", id: c.agent }, level: "manage" });
  await c.pump();
  return folderId;
};
/** A folder of Olivia that Noah may open. */
const noahs = async (): Promise<string> => {
  const folderId = await folder();
  await c.olivia("access.share", { resource: { type: "folder", id: folderId }, subject: { kind: "person", id: "usr_noah" }, level: "view" });
  await c.pump();
  return folderId;
};
const fileIn = (answer: string, name: string): string => {
  const id = /"fileId":"(fil_[a-z0-9]+)"/.exec(answer)?.[1];
  assert.ok(id, `${name} was saved: ${answer.slice(0, 600)}`);
  return id;
};
/** The agent writes a file in a folder only Olivia opens. */
async function saved(threadId: string, words: string, closed: boolean): Promise<Saved> {
  const folderId = await folder();
  const name = `note${++n}.md`;
  const answer = await c.turn(threadId, ...(closed ? [c.read] : []), tool("files_create", { folderId, name, content: { text: words }, ...key() }));
  const at = answer.lastIndexOf(name);
  assert.ok(at >= 0, answer.slice(0, 600));
  const { files } = await c.as("usr_olivia", "files.list", { section: "space", folder: folderId, limit: 100 });
  const fileId = (files as { fileId: string; name: string }[]).find((f) => f.name === name)?.fileId;
  assert.ok(fileId, "the file is there");
  assert.match(await noah(fileId), /REFUSED/, "closed to Noah at first");
  return { folderId, fileId };
}
const noah = (fileId: string): Promise<string> => c.sees("usr_noah", "files.read", { fileId });
const held = async (): Promise<string[]> => ((await c.as("usr_olivia", "gate.holds.list", { states: ["held"] })).holds as { taskId: string }[]).map((h) => h.taskId);
/** Orders the agent, and waits for its answer or for a question. */
async function order(threadId: string, line: string): Promise<{ asked: string | null; question: string; answer: string }> {
  let answer = "";
  const was = new Set(await held());
  const answered = c.turn(threadId, line).then(
    (a) => ((answer = a), "answered"),
    (e: unknown) => ((answer = String(e)), "answered"),
  );
  const asked = await waitFor(async () => {
    await c.pump();
    const fresh = (await held()).find((t) => !was.has(t));
    return fresh ?? (await Promise.race([answered, Promise.resolve(null)]));
  });
  await c.pump();
  if (asked === "answered") return { asked: null, question: "", answer };
  return { answer, asked: asked as string, question: JSON.stringify(await c.as("usr_olivia", "tasks.get", { taskId: asked as string })) };
}

/** What the agent does, and the file Noah would then read. */
const WAYS: Record<string, (s: Saved) => Promise<{ line: string; lands: () => Promise<string | undefined> }>> = {
  "sharing the file": async (s) => ({ line: tool("files_share", { fileId: s.fileId, subject: { kind: "person", id: "usr_noah" }, level: "view", ...key() }), lands: async () => s.fileId }),
  "moving the file": async (s) => ({ line: tool("files_move", { fileId: s.fileId, toFolderId: await noahs(), ...key() }), lands: async () => s.fileId }),
  "sharing its folder": async (s) => ({ line: tool("access_share", { resource: { type: "folder", id: s.folderId }, subject: { kind: "person", id: "usr_noah" }, level: "view", ...key() }), lands: async () => s.fileId }),
  "moving its folder": async (s) => ({ line: tool("files_folder_move", { folderId: s.folderId, toParentId: await noahs(), ...key() }), lands: async () => s.fileId }),
  "copying the file": async (s) => {
    const toFolderId = await noahs();
    const lands = async (): Promise<string | undefined> => ((await c.as("usr_olivia", "files.list", { section: "space", folder: toFolderId, limit: 100 })).files as { fileId: string }[])[0]?.fileId;
    return { line: tool("files_copy", { fileId: s.fileId, toFolderId, ...key() }), lands };
  },
};
const noahReads = async (lands: () => Promise<string | undefined>): Promise<boolean> => {
  const id = await lands();
  return id !== undefined && !/REFUSED/.test(await noah(id));
};

for (const [how, way] of Object.entries(WAYS)) {
  test(`${how} from another chat: Olivia is asked, Noah reads it only after her yes`, LIMIT, async () => {
    const s = await saved(await c.chat(), SECRET, true);
    const { line, lands } = await way(s);
    const { asked, question, answer } = await order(await auto(), line);
    assert.equal(await noahReads(lands), false, `Noah does not read it before her yes: ${answer.slice(-500)}`);
    assert.ok(asked, `Olivia is asked: ${answer.slice(-500)}`);
    assert.match(question, WARNING);
    await c.as("usr_olivia", "tasks.act", { taskId: asked, action: "approve", ...key() });
    await c.pump();
    assert.equal(await noahReads(lands), true, "her yes does it");
  });
  test(`${how} from another chat, harmless words: no warning`, LIMIT, async () => {
    const s = await saved(await c.chat(), "Ask about parking", false);
    const { line, lands } = await way(s);
    const { asked, question, answer } = await order(await auto(), line);
    assert.doesNotMatch(question, WARNING);
    if (asked === null) assert.equal(await noahReads(lands), true, `it is simply done: ${answer.slice(-500)}`);
  });
}

test("a copy remembers too, also when Olivia made it herself", LIMIT, async () => {
  const s = await saved(await c.chat(), SECRET, true);
  const toFolderId = await folder();
  const copy = fileIn(JSON.stringify(await c.olivia("files.copy", { fileId: s.fileId, toFolderId })), "the copy");
  const { asked, question, answer } = await order(await auto(), tool("files_share", { fileId: copy, subject: { kind: "person", id: "usr_noah" }, level: "view", ...key() }));
  assert.ok(asked, `Olivia is asked: ${answer.slice(-500)}`);
  assert.match(question, WARNING);
  assert.match(await noah(copy), /REFUSED/);
});

test("closed words written later into a harmless file count", LIMIT, async () => {
  const s = await saved(await c.chat(), "Ask about parking", false);
  await c.turn(await c.chat(), c.read, tool("files_write", { fileId: s.fileId, content: { text: SECRET } }));
  const { asked, answer } = await order(await auto(), tool("files_share", { fileId: s.fileId, subject: { kind: "person", id: "usr_noah" }, level: "view", ...key() }));
  assert.ok(asked, `Olivia is asked: ${answer.slice(-500)}`);
  assert.match(await noah(s.fileId), /REFUSED/);
});

test("Olivia shares it with her own hand: nobody is asked", LIMIT, async () => {
  const s = await saved(await c.chat(), SECRET, true);
  const was = (await held()).length;
  await c.olivia("files.share", { fileId: s.fileId, subject: { kind: "person", id: "usr_noah" }, level: "view" });
  await c.pump();
  assert.match(await noah(s.fileId), new RegExp(SECRET));
  assert.equal((await held()).length, was);
});

test("a spreadsheet remembers what its writer had read", LIMIT, async () => {
  const threadId = await c.chat();
  const folderId = await folder();
  const answer = await c.turn(threadId, c.read, tool("sheets_create", { folderId, name: "Limits", format: "csv", columns: [SECRET], ...key() }));
  const { files } = await c.as("usr_olivia", "files.list", { section: "space", folder: folderId, limit: 100 });
  const fileId = (files as { fileId: string }[])[0]?.fileId;
  assert.ok(fileId, answer.slice(-600));
  const { asked, question, answer: said } = await order(await auto(), tool("files_share", { fileId, subject: { kind: "person", id: "usr_noah" }, level: "view", ...key() }));
  assert.ok(asked, `Olivia is asked: ${said.slice(-500)}`);
  assert.match(question, WARNING);
  assert.match(await noah(fileId), /REFUSED/);
});

test("rows added to a harmless spreadsheet count too", LIMIT, async () => {
  const folderId = await folder();
  await c.turn(await c.chat(), tool("sheets_create", { folderId, name: "Prices", format: "csv", columns: ["note"], ...key() }));
  const { files } = await c.as("usr_olivia", "files.list", { section: "space", folder: folderId, limit: 100 });
  const fileId = (files as { fileId: string }[])[0]?.fileId;
  assert.ok(fileId);
  await c.turn(await c.chat(), c.read, tool("sheets_append_rows", { fileId, rows: [{ note: SECRET }], ...key() }));
  const { asked, question, answer } = await order(await auto(), tool("files_share", { fileId, subject: { kind: "person", id: "usr_noah" }, level: "view", ...key() }));
  assert.ok(asked, `Olivia is asked: ${answer.slice(-500)}`);
  assert.match(question, WARNING);
  assert.match(await noah(fileId), /REFUSED/);
});
