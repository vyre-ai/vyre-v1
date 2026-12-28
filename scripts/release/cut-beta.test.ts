// One command cuts a beta: the next number, the What's new from what went in since the last beta, and no push line unless the public copy is good.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { BETA_LINE, cardFor, nextBeta, pushSteps, refusals, wentIn } from "./cut-beta.ts";

test("the next beta is one more than the last published one", () => {
  assert.deepEqual(nextBeta(["v1.9.0", "v2.0.0", "v2.0.1-beta.1", "v2.0.1-beta.2", "channel-beta"]), {
    version: "2.0.1-beta.3",
    previous: "2.0.1-beta.2",
  });
});

test("after a release the next beta is the first of the next patch", () => {
  assert.deepEqual(nextBeta(["v2.0.1-beta.3", "v2.0.1"]), { version: "2.0.2-beta.1", previous: "2.0.1" });
  assert.throws(() => nextBeta(["channel-beta"]), /no published version/);
});

function repo(): { root: string; write: (name: string, text: string) => void; commit: (at: number) => string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cut-"));
  const git = (args: string[], env: Record<string, string> = {}): string =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", env: { ...process.env, ...env } }).trim();
  git(["init", "-q"]);
  fs.mkdirSync(path.join(root, "changelog.d"));
  return {
    root,
    write: (name, text) => fs.writeFileSync(path.join(root, "changelog.d", name), text),
    commit: (at) => {
      const date = `${1_700_000_000 + at} +0000`;
      git(["add", "-A"]);
      git(["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x", "--allow-empty"], {
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      });
      return git(["rev-parse", "HEAD"]);
    },
  };
}

test("only what went in since the last beta is told, newest first, also a line added to an older note", () => {
  const r = repo();
  r.write("README.md", "- not a note\n");
  r.write("old.md", "- Old work.\n\n## What's new\n\n- Told last time.\n");
  r.write("grown.md", "- Grown.\n\n## What's new\n\n- Told last time too.\n");
  const since = r.commit(1);
  r.write("grown.md", "- Grown.\n\n## What's new\n\n- Told last time too.\n- A line added since.\n");
  r.commit(2);
  r.write("files.md", "- Files: upload works.\n\n## What's new\n\n- Drop a file on a chat to send it.\n");
  r.write("quiet.md", "- Server: a slow read is faster.\n");
  const to = r.commit(3);
  assert.deepEqual(wentIn(r.root, since, to), [
    { name: "files", whatsNew: ["Drop a file on a chat to send it."], entry: "Files: upload works." },
    { name: "quiet", whatsNew: [], entry: "Server: a slow read is faster." },
    { name: "grown", whatsNew: ["A line added since."], entry: "" },
  ]);
});

test("the card says it is a beta, takes one line from each piece before a second, and names what has no line", () => {
  const piece = (name: string, ...whatsNew: string[]) => ({ name, whatsNew, entry: `${name} entry.` });
  const card = cardFor([
    piece("a", "A one.", "A two.", "A three."),
    piece("b", "B one."),
    { name: "c", whatsNew: [], entry: "Tests clean up." },
    piece("d", "D one.", "x".repeat(141)),
    piece("e", "E one."),
    piece("f", "F one."),
  ]);
  assert.deepEqual(card.lines, [BETA_LINE, "A one.", "B one.", "D one.", "E one.", "F one."]);
  assert.deepEqual(card.left, ["A two.", "x".repeat(141), "A three."]);
  assert.deepEqual(card.silent, ["c"]);
});

test("a piece without a line gives the first sentence of its change note, unless it is about our own checks", () => {
  const note = (name: string, entry: string) => ({ name, whatsNew: [], entry });
  const card = cardFor([
    note("a", "Chat: Stop works with a normal press. The rest is for engineers."),
    note("b", "Tests now clean up after themselves."),
    note("c", "Before a release, a browser walks the first chat."),
    { name: "d", whatsNew: ["Upload a file by dropping it."], entry: "Files: upload." },
    note("e", `${"y".repeat(141)}.`),
  ]);
  assert.deepEqual(card.lines, [BETA_LINE, "Upload a file by dropping it.", "Chat: Stop works with a normal press."]);
  assert.deepEqual(card.borrowed, ["Chat: Stop works with a normal press."]);
  assert.deepEqual(card.silent, ["b", "c", "e"]);
});

test("no push line for a copy that failed a check or does not follow the last published one", () => {
  const good = "== 4. public commit abc\n8 files, 4 cached, 0 failed, 0 with skipped tests\n";
  assert.deepEqual(refusals(good, "prev1", "prev1"), []);
  assert.match(refusals(good, "older", "prev1").join(), /does not follow/);
  assert.match(refusals("FAIL standard\n", "p", "p").join(), /a check failed/);
  assert.match(refusals("standard     FAIL     6s\n8 files, 0 failed\n", "p", "p").join(), /a check failed/);
  assert.match(refusals("8 files, 0 cached, 2 failed, 0 with\n", "p", "p").join(), /a check failed/);
  assert.match(refusals("== 7. release tests\n", "p", "p").join(), /did not report/);
});

test("a good copy is tested on GitHub before it gets its tag, under the release's own name", () => {
  const copy = "0123456789abcdef0123456789abcdef01234567";
  const [first = "", tests = "", windows = "", tag = "", ...more] = pushSteps("/r", "o/n", "2.0.1-beta.6", copy);
  assert.equal(first, `git -C /r push origin ${copy}:refs/heads/hotfix/v2.0.1-beta.6`);
  assert.equal(tests, "gh workflow run main.yml --repo o/n --ref hotfix/v2.0.1-beta.6");
  assert.equal(windows, "gh workflow run desktop.yml --repo o/n --ref hotfix/v2.0.1-beta.6 -f os=windows");
  assert.equal(
    tag,
    `git -C /r push --atomic origin ${copy}:refs/heads/hotfix/v2.0.1-beta.6 ${copy}:refs/tags/v2.0.1-beta.6`,
  );
  assert.deepEqual(more, []);
  assert.doesNotMatch([first, tests, windows].join(), /refs\/tags/);
});

test("a repaired copy takes the place of the red one, and of nothing else", () => {
  const [red, copy] = ["a".repeat(40), "b".repeat(40)];
  const [first = ""] = pushSteps("/r", "o/n", "2.0.1-beta.6", copy, red);
  assert.equal(
    first,
    `git -C /r push --force-with-lease=refs/heads/hotfix/v2.0.1-beta.6:${red} origin ${copy}:refs/heads/hotfix/v2.0.1-beta.6`,
  );
  // the same copy again needs no force
  assert.doesNotMatch(pushSteps("/r", "o/n", "2.0.1-beta.6", copy, copy)[0] ?? "", /force/);
});

test("a repair the last beta has and the shared version lacks stops the cut, by name", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-cut-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...a: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const put = (file: string, text: string) => {
    fs.writeFileSync(path.join(dir, file), text);
    git("add", file);
    git("commit", "-q", "-m", file);
  };
  git("init", "-q", "-b", "shared");
  put("a.ts", "as released\n");
  git("remote", "add", "origin", dir);
  git("tag", "v2.0.1-beta.7");
  git("checkout", "-q", "-b", "hotfix");
  put("repair.ts", "the repair\n");
  git("update-ref", "refs/beta-source/2.0.1-beta.7", "HEAD");
  git("checkout", "-q", "shared");
  put("b.ts", "work goes on\n");
  const cut = () =>
    spawnSync(process.execPath, [path.join(import.meta.dirname, "cut-beta.ts"), "--to", "shared", "--notes-only"], { cwd: dir, encoding: "utf8", env: { ...process.env, LOOKED: "" } });
  const refused = cut();
  assert.equal(refused.status, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /repair\.ts/);
  git("cherry-pick", "hotfix");
  const taken = cut();
  assert.equal(taken.status, 0, taken.stdout + taken.stderr);
});

test("a version with an old engine copy is not cut: no old-company run, no public copy", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-cut-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...a: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "shared");
  fs.mkdirSync(path.join(dir, "modules/engine"), { recursive: true });
  const pins = ["claude", "codex", "grok"].map((p) => `{ program: "${p}", version: "1.0" }`).join("\n");
  fs.writeFileSync(path.join(dir, "modules/engine/engine-pins.ts"), pins);
  git("add", "-A");
  git("commit", "-q", "-m", "pins");
  git("remote", "add", "origin", dir);
  git("tag", "v2.0.1-beta.7");
  git("update-ref", "refs/beta-source/2.0.1-beta.7", "HEAD");
  fs.writeFileSync(path.join(dir, "news.json"), JSON.stringify({ version: "2.0.1-beta.8", lines: [] }));
  // the makers' list, served here: ours is from long ago and a newer one exists
  const server = http.createServer((_, res) => res.end(JSON.stringify({ "dist-tags": { latest: "2.0" }, time: { "1.0": "2020-01-01T00:00:00Z", "2.0": "2020-02-01T00:00:00Z" } })));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const run = await new Promise<{ code: number; out: string }>((done) => {
    execFile(
      process.execPath,
      [path.join(import.meta.dirname, "cut-beta.ts"), "--to", "shared", "--news", path.join(dir, "news.json")],
      { cwd: dir, env: { ...process.env, LOOKED: "", VYRE_ENGINE_REGISTRY: `http://127.0.0.1:${port}`, VYRE_PUBLIC_COPY: "/nonexistent" } },
      (e, stdout, stderr) => done({ code: e === null ? 0 : Number(e.code), out: stdout + stderr }),
    );
  });
  assert.equal(run.code, 1, run.out);
  assert.match(run.out, /claude 1\.0 came out \d+ days ago, the newest is 2\.0/);
});
