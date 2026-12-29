// Sign-in files a crash left on the disk (left-signins.ts): found by the names Vyre wrote down and the ones older versions used, never through a link and never one an engine runs on; the list of names
// follows what is really there.
// @reads /modules/engine/credential-files.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { engineHome, placeCredentialFiles, placedList } from "../credential-files.ts";
import { leftSignins } from "../left-signins.ts";
import { workFolder } from "../sandbox.ts";

function space(t: TestContext) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-left-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cwd = workFolder(dir, "usr_dana", "thr_1");
  const home = engineHome(dir, cwd);
  /** What a crash leaves: the file, and nobody who runs on it. */
  const leave = (rel: string, text: string): string => {
    const p = path.join(home, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text, { mode: 0o600 });
    return p;
  };
  return { dir, cwd, home, leave };
}
const found = (dir: string): Array<[string, Record<string, string | null>]> =>
  leftSignins(dir).map((l) => [l.person, l.files]);

test("the sign-in files older versions left are found by name, one sign-in at a time, and clearing one leaves everything else", (t) => {
  const s = space(t);
  assert.deepEqual(found(s.dir), []);
  const codex = s.leave(".codex/auth.json", "codex-text");
  const grok = s.leave(".grok/auth.json", "grok-text");
  const other = s.leave(".codex/config.toml", "mine");
  assert.deepEqual(found(s.dir), [
    ["usr_dana", { ".codex/auth.json": "codex-text" }],
    ["usr_dana", { ".grok/auth.json": "grok-text" }],
  ]);
  assert.equal(leftSignins(s.dir)[0]!.clear(), true);
  assert.deepEqual([codex, grok, other].map((p) => fs.existsSync(p)), [false, true, true]);
});

test("Vyre writes down which files it placed, before it places them; a file under another name is found after a crash by that list", (t) => {
  const s = space(t);
  const placed = placeCredentialFiles(s.dir, s.cwd, JSON.stringify({ ".new-cli/token.json": "secret-text" }));
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(placedList(s.home), "utf8")) as object), [".new-cli/token.json"]);
  assert.equal(fs.readFileSync(placedList(s.home), "utf8").includes("secret-text"), false, "names and numbers only");
  assert.deepEqual(found(s.dir), [], "an engine runs on it");
  placed.release();
  assert.equal(fs.existsSync(placedList(s.home)), false, "nothing placed, nothing listed");
  // the crash: the list and the file are there, the engine is not
  s.leave(".new-cli/token.json", "secret-text");
  fs.writeFileSync(placedList(s.home), JSON.stringify({ ".new-cli/token.json": "no-1" }));
  const [left] = leftSignins(s.dir);
  assert.deepEqual([left!.files, left!.signinNo], [{ ".new-cli/token.json": "secret-text" }, "no-1"]);
  assert.equal(left!.clear(), true);
  assert.deepEqual([found(s.dir).length, fs.existsSync(placedList(s.home))], [0, false]);
});

test("a file an engine started on after it was found is not cleared under it", (t) => {
  const s = space(t);
  const p = s.leave(".codex/auth.json", "left");
  const [left] = leftSignins(s.dir);
  const placed = placeCredentialFiles(s.dir, s.cwd, JSON.stringify({ ".codex/auth.json": "running" }));
  assert.equal(left!.clear(), false);
  assert.equal(fs.readFileSync(p, "utf8"), "running");
  placed.release();
});

test("nothing outside the person's own home is read or cleared: not by a name that climbs, not through a linked folder; a link in the file's place goes and what it points to stays", (t) => {
  const s = space(t);
  const outside = path.join(s.dir, "outside");
  fs.mkdirSync(outside);
  const kept = path.join(outside, "auth.json");
  fs.writeFileSync(kept, "not yours");
  fs.mkdirSync(s.home, { recursive: true });
  fs.symlinkSync(outside, path.join(s.home, ".codex"));
  fs.writeFileSync(placedList(s.home), JSON.stringify(["../../../outside/auth.json", kept, "", 7]));
  assert.deepEqual(found(s.dir), []);
  fs.mkdirSync(path.join(s.home, ".grok"));
  fs.symlinkSync(kept, path.join(s.home, ".grok/auth.json"));
  const [left] = leftSignins(s.dir);
  assert.deepEqual(left!.files, { ".grok/auth.json": null }, "never read through the link");
  assert.equal(left!.clear(), true);
  assert.equal(fs.readFileSync(kept, "utf8"), "not yours");
});

test("a list that can not be read does not hide the known names", (t) => {
  const s = space(t);
  s.leave(".codex/auth.json", "x");
  fs.writeFileSync(placedList(s.home), "{half");
  assert.equal(found(s.dir).length, 1);
});

test("the list keeps the number of the sign-in a file was placed for, and no number for a file two sign-ins ran on", (t) => {
  const s = space(t);
  const listed = (): unknown => JSON.parse(fs.readFileSync(placedList(s.home), "utf8"));
  const files = (v: string): string => JSON.stringify({ ".new-cli/token.json": v });
  const one = placeCredentialFiles(s.dir, s.cwd, files("a"), "no-1");
  assert.deepEqual(listed(), { ".new-cli/token.json": "no-1" });
  const two = placeCredentialFiles(s.dir, s.cwd, files("b"), "no-2");
  assert.deepEqual(listed(), { ".new-cli/token.json": "" });
  one.release();
  two.release();
  assert.equal(fs.existsSync(placedList(s.home)), false);
});

test("files an earlier version left carry no number", (t) => {
  const s = space(t);
  s.leave(".codex/auth.json", "codex-text");
  assert.equal(leftSignins(s.dir)[0]!.signinNo, undefined);
});
