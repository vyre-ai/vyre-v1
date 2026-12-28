// What an agent's look at its own page may take from its computer (guard's conditions): the page's folder, and nothing hidden, linked or past the limits. The reader is the real program, run here on a
// real folder.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PAGE_READER, readPage } from "../page-files.ts";
import { harness, reset } from "../fixtures/harness.ts";
import type { TermCtx } from "../projections.ts";

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "vyre-page-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}
type Got = { files?: Record<string, string>; entry?: string; error?: string };
const read = (home: string, path: string, maxFiles = 500, maxBytes = 1_000_000): Got =>
  JSON.parse(execFileSync(process.execPath, ["-e", PAGE_READER, "--", path, String(maxFiles), String(maxBytes)], { env: { HOME: home }, encoding: "utf8" })) as Got;
const names = (r: Got): string[] => Object.keys(r.files ?? {}).sort();

test("the page and what lies under its folder are read, by the file or by the folder, from home or a full path", () => {
  const home = folder({ "site/index.html": "<h1>hi</h1>", "site/css/a.css": "h1{}", "other.txt": "not part of it" });
  for (const path of ["site", "site/index.html", "~/site", join(home, "site")]) {
    const r = read(home, path);
    assert.equal(r.entry, "index.html", path);
    assert.deepEqual(names(r), ["css/a.css", "index.html"], path);
    assert.equal(Buffer.from(r.files!["index.html"]!, "base64").toString(), "<h1>hi</h1>");
  }
  rmSync(home, { recursive: true, force: true });
});

test("hidden files and folders are not read, and a page inside a hidden folder is refused", () => {
  const home = folder({ "site/index.html": "x", "site/.env": "KEY=1", "site/.git/config": "c", ".secret/index.html": "s", ".secret/id": "k" });
  assert.deepEqual(names(read(home, "site")), ["index.html"]);
  assert.deepEqual(read(home, ".secret"), { error: "hidden" });
  assert.deepEqual(read(home, ".secret/index.html"), { error: "hidden" });
  rmSync(home, { recursive: true, force: true });
});

test("links are never followed out of the folder: not a file, not a folder, not the page itself, and not a link to a hidden folder", () => {
  const outside = folder({ "secret.txt": "someone else" });
  const home = folder({ "site/index.html": "x", ".keys/index.html": "k" });
  symlinkSync(join(outside, "secret.txt"), join(home, "site/s.txt"));
  symlinkSync(outside, join(home, "site/dir"));
  symlinkSync(join(outside, "secret.txt"), join(home, "page.html"));
  symlinkSync(join(home, ".keys"), join(home, "nice"));
  assert.deepEqual(names(read(home, "site")), ["index.html"]);
  assert.deepEqual(read(home, "page.html"), { error: "link" });
  assert.deepEqual(read(home, "nice/index.html"), { error: "hidden" });
  rmSync(home, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

test("only an html page, and never more than the limits allow", () => {
  const home = folder({ "a/index.html": "x", "a/b.bin": "0123456789", "a/c.bin": "1", "n.txt": "t" });
  assert.deepEqual(read(home, "n.txt"), { error: "not_html" });
  assert.deepEqual(read(home, "missing.html"), { error: "not_found" });
  assert.deepEqual(read(home, "a", 500, 8), { error: "too_big" });
  assert.deepEqual(read(home, "a", 2), { error: "too_many" });
  assert.deepEqual(read("/", "page.html"), { error: "not_found" });
  rmSync(home, { recursive: true, force: true });
});

function space(ownerId: string | undefined) {
  reset();
  const hn = harness();
  const ran: Array<{ argv: readonly string[]; user?: number; home?: string }> = [];
  const manager = {
    exec: async (_: string, argv: readonly string[], o?: { user?: number; env?: Readonly<Record<string, string>> }) => {
      ran.push({ argv, ...(o?.user === undefined ? {} : { user: o.user }), ...(o?.env?.["HOME"] ? { home: o.env["HOME"] } : {}) });
      return { code: 0, stdout: JSON.stringify({ files: { "index.html": "eA==" }, entry: "index.html" }), stderr: "" };
    },
  };
  const ctx: TermCtx = {
    ...hn.ctx,
    call: (async (cap: string) =>
      cap === "agents.get" ? { agent: { agentId: "agt_test", name: "Dex", ...(ownerId ? { ownerId } : {}), kind: "agent" } } : undefined) as never,
  };
  return { ctx, manager, ran };
}
const page = (person: string) => ({ agentId: "agt_test", person, path: "site" });

test("a shared agent's turn for a person reads as that person, in their own folder; for the owner or for nobody it reads as the agent", async () => {
  const s = space("usr_maya");
  await readPage(s.ctx, page("usr_ben"), s.manager);
  await readPage(s.ctx, page("usr_maya"), s.manager);
  await readPage(s.ctx, page(""), s.manager);
  assert.ok((s.ran[0]!.user ?? 0) >= 20000);
  assert.match(s.ran[0]!.home!, /^\/people\//);
  assert.deepEqual([s.ran[1]!.user, s.ran[1]!.home], [undefined, "/home/agent"]);
  assert.deepEqual([s.ran[2]!.user, s.ran[2]!.home], [undefined, "/home/agent"]);
});

test("nothing is read when it cannot be decided whose files these are, or there is no computer", async () => {
  const s = space("usr_maya");
  const { call: _call, ...noCall } = s.ctx;
  await assert.rejects(readPage(noCall, page("usr_ben"), s.manager), /Try again/);
  await assert.rejects(readPage(s.ctx, page("usr_ben"), null), /no computer of its own/);
  assert.equal(s.ran.length, 0);
});

test("what the reader refuses comes back as a sentence", async () => {
  const s = space(undefined);
  const manager = { exec: async () => ({ code: 0, stdout: '{"error":"hidden"}', stderr: "" }) };
  await assert.rejects(readPage(s.ctx, page(""), manager), /hidden folder/);
});

test("a page file with a hidden name is refused", () => {
  const home = folder({ "site/.draft.html": "x" });
  assert.deepEqual(read(home, "site/.draft.html"), { error: "hidden" });
  rmSync(home, { recursive: true, force: true });
});

test("a folder swapped for a link while the page is read lets nothing hidden through", () => {
  const home = folder({ "site/index.html": "x", "site/d/id": "fine", ".secret/id": "TOPSECRET" });
  const hook = join(home, "swap.cjs");
  // the swap happens in the one moment that matters: after the folder was listed, before the file is opened
  writeFileSync(
    hook,
    `const fs = require("node:fs"), open = fs.openSync;
fs.openSync = (f, ...rest) => {
  if (String(f).endsWith("/site/d/id")) {
    fs.renameSync(${JSON.stringify(join(home, "site/d"))}, ${JSON.stringify(join(home, "moved"))});
    fs.symlinkSync(${JSON.stringify(join(home, ".secret"))}, ${JSON.stringify(join(home, "site/d"))});
  }
  return open(f, ...rest);
};`,
  );
  const r = JSON.parse(execFileSync(process.execPath, ["--require", hook, "-e", PAGE_READER, "--", "site", "500", "1000000"], { env: { HOME: home }, encoding: "utf8" })) as Got;
  assert.deepEqual(names(r), ["index.html"]);
  rmSync(home, { recursive: true, force: true });
});
