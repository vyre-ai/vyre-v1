// A file with parts hidden from AI whose text changes, on a booted server: an agent that opens it with its own tool gets the last version a person reviewed, and search gives it nothing of the new
// text, until a person marks the new one reviewed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, clock, connect, newAgent, say, seededDir, standIn } from "./memory-live-kit.ts";

test("an agent keeps the last reviewed version of a changed file until a person reviews it again", { timeout: 200_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, standIn);
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let n = 0;
  type Answer = {
    roots: { key: string; folderId?: string }[];
    file: { fileId: string };
    state: string;
    text: string;
    versions: { versionId: string }[];
  };
  const ok = async (cap: string, input: Record<string, unknown>): Promise<Answer> => {
    let r = await call(d, cap, { idempotencyKey: `rr-${++n}`, ...input });
    if (r.status === 422 && JSON.stringify(r.data).includes("idempotencyKey")) r = await call(d, cap, input);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 400)}`);
    return r.data as Answer;
  };
  await connect(d);
  const agent = await newAgent(d, "Reader");
  const folderId = (await ok("files.tree", {})).roots.find((r) => r.key === "personal" && r.folderId)!.folderId!;
  const { fileId } = (await ok("files.create", { folderId, name: "Intake.txt", content: { text: "Client Elena Rivera slipped." } }))
    .file;
  await ok("access.share", { resource: { type: "file", id: fileId }, subject: { kind: "agent", id: agent.id }, level: "edit" });
  await ok("files.agent_access.set", { target: { type: "file", id: fileId }, value: "redact" });
  await ok("files.marks.add", { target: { type: "file", id: fileId }, kind: "redact", shape: "span", text: "Elena Rivera" });
  await ok("files.review", { fileId });

  const asks = async (tool: string, input: Record<string, unknown>): Promise<string> =>
    (await say(d, agent.id, `TOOL ${tool} ${JSON.stringify(input)}`, `rr-say-${++n}`)).reply;
  assert.match(await asks("files_read", { fileId, as: "text" }), /Client \[REDACTED\] slipped\./);

  await ok("files.write", { fileId, content: { text: "Client Elena Rivera slipped. Witness Dana Wolfe." } });
  const changed = await asks("files_read", { fileId, as: "text" });
  assert.match(changed, /Client \[REDACTED\] slipped\./, "the reviewed text");
  assert.doesNotMatch(changed, /Wolfe/);
  const versionId = (await ok("files.versions", { fileId })).versions[0]!.versionId;
  const newest = await asks("files_read", { fileId, as: "text", versionId });
  assert.match(newest, /changed since a person last looked/, "the new version by its number: refused, with what to do");
  assert.doesNotMatch(newest, /Wolfe/);
  await d.hooks?.pump?.();
  assert.doesNotMatch(await asks("search_query", { q: "witness" }), /Wolfe/, "search");
  assert.equal((await ok("files.marks.list", { fileId })).state, "needs_review", "the screen offers Mark reviewed");
  assert.match((await ok("files.read", { fileId, as: "text" })).text, /Dana Wolfe/, "a person reads the new text");

  // read and written in one turn, so the agent did read the file before it writes
  const write = `TOOL files_read ${JSON.stringify({ fileId, as: "text" })}\nTOOL files_write ${JSON.stringify({ fileId, content: { text: "Client [REDACTED] slipped. Call back." } })}`;
  const over = (await say(d, agent.id, write, `rr-say-${++n}`)).reply;
  assert.match(over, /a person has to review the new text first/, "the older text is not written over the newer one");
  assert.match((await ok("files.read", { fileId, as: "text" })).text, /Dana Wolfe/, "what the person added is still there");
  // the two ways an agent gets the newest version number without seeing that text: it asks for the details of the file, or it writes in a later chat
  const [read, put] = write.split("\n");
  for (const lines of [`${read}\nTOOL files_get ${JSON.stringify({ fileId })}\n${put}`, put!]) {
    clock.t += 60_000;
    await say(d, agent.id, lines, `rr-say-${++n}`);
    assert.match((await ok("files.read", { fileId, as: "text" })).text, /Dana Wolfe/, lines);
  }
  const early = await call(d, "files.review", { fileId, version: 1 });
  assert.match(JSON.stringify(early.data), /version_conflict/, "Mark reviewed on the text of before");
  const copy = (await ok("files.copy", { fileId, toFolderId: folderId, name: "First.txt" })).file.fileId;
  await ok("access.share", { resource: { type: "file", id: copy }, subject: { kind: "agent", id: agent.id }, level: "view" });
  assert.doesNotMatch(await asks("files_read", { fileId: copy, as: "text" }), /Wolfe|Rivera/, "a copy waits like the file it came from");

  await ok("files.review", { fileId });
  assert.match(await asks("files_read", { fileId, as: "text" }), /Client \[REDACTED\] slipped\. Witness Dana Wolfe\./);

  // the hidden name is rewritten, so nobody knows any more where it was: a copy made before anybody opened the file waits too
  await ok("files.write", { fileId, content: { text: "Client E. Rivera slipped." } });
  const lost = (await ok("files.copy", { fileId, toFolderId: folderId, name: "Second.txt" })).file.fileId;
  await ok("access.share", { resource: { type: "file", id: lost }, subject: { kind: "agent", id: agent.id }, level: "view" });
  assert.doesNotMatch(await asks("files_read", { fileId: lost, as: "text" }), /Rivera/, "a copy with a lost part waits");
});
