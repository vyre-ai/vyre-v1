import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { carried } from "./carried.ts";
import { main } from "./cli.ts";

const lines = (over: Record<number, string> = {}) =>
  Array.from({ length: 20 }, (_, i) => over[i] ?? `line ${i}`).join("\n") + "\n";

/** A shared version, its cleaned copy with another history, and the release: that copy plus one repair. */
function world(t: { after(fn: () => void): void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-carried-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...a: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const put = (files: Record<string, string>, say: string) => {
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
    git("add", "-A");
    git("commit", "-q", "-m", say);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "shared");
  put({ "a.ts": lines({ 0: "a private name" }), "b.ts": lines() }, "shared");
  git("checkout", "-q", "--orphan", "public");
  const base = put({ "a.ts": lines({ 0: "a sample name" }) }, "the first cleaned copy");
  const release = put(
    { "a.ts": lines({ 0: "a sample name", 10: "repaired" }), "new.test.ts": "its test\n" },
    "a repair on the release",
  );
  git("tag", "v2.0.0");
  git("update-ref", "refs/cleaned/v2.0.0", base);
  git("checkout", "-q", "shared");
  return { dir, git, put, base, release };
}

test("a repair that is only on the release is named, the cleaned names are not", (t) => {
  const w = world(t);
  w.put({ "b.ts": lines({ 3: "newer work" }) }, "work goes on");
  assert.deepEqual(carried(w.dir, "v2.0.0", "shared"), {
    compared: 2,
    missing: ["a.ts", "new.test.ts"],
    unclear: [],
  });
});

test("half a repair is still a missing one", (t) => {
  const w = world(t);
  w.put({ "a.ts": lines({ 0: "a private name", 10: "repaired" }) }, "without its test");
  const found = carried(w.dir, "v2.0.0", "shared");
  assert.deepEqual(found, { compared: 2, missing: ["new.test.ts"], unclear: [] });
});

test("nothing is missing when the repair is in", (t) => {
  const w = world(t);
  w.put({ "a.ts": lines({ 0: "a private name", 10: "repaired" }), "new.test.ts": "its test\n" }, "taken over");
  assert.deepEqual(carried(w.dir, "v2.0.0", "shared"), { compared: 2, missing: [], unclear: [] });
});

test("the same place changed on both sides is for a person to look at, until the release is taken in", (t) => {
  const w = world(t);
  w.put(
    { "a.ts": lines({ 0: "a private name", 10: "repaired in a better way" }), "new.test.ts": "its test\n" },
    "taken over",
  );
  assert.deepEqual(carried(w.dir, "v2.0.0", "shared"), { compared: 2, missing: [], unclear: ["a.ts"] });
  w.git("merge", "-q", "-s", "ours", "--allow-unrelated-histories", "-m", "2.0.0 is taken in", "v2.0.0");
  assert.equal(carried(w.dir, "v2.0.0", "shared"), "taken in");
});

test("joining a branch that was started from the release does not count as taking the release in", (t) => {
  const w = world(t);
  w.git("checkout", "-q", "-b", "phone", "v2.0.0");
  w.put({ "phone.ts": "a phone screen\n" }, "work on top of the release");
  w.git("checkout", "-q", "shared");
  w.git("merge", "-q", "-s", "ours", "--allow-unrelated-histories", "-m", "phone is joined", "phone");
  assert.deepEqual(carried(w.dir, "v2.0.0", "shared"), {
    compared: 2,
    missing: ["a.ts", "new.test.ts"],
    unclear: [],
  });
});

test("a generated file is compared like any other, also where git is told to keep our side", (t) => {
  const w = world(t);
  w.git("config", "merge.ours.driver", "true");
  w.put({ ".gitattributes": "a.ts merge=ours\n", "a.ts": lines({ 0: "a private name", 15: "newer work" }) }, "work");
  assert.deepEqual(carried(w.dir, "v2.0.0", "shared"), {
    compared: 2,
    missing: ["a.ts", "new.test.ts"],
    unclear: [],
  });
});

test("a next version built on top of the release is refused: every public copy is, with or without the repairs", (t) => {
  const w = world(t);
  w.git("checkout", "-q", "public");
  w.put({ "a.ts": lines({ 0: "a sample name" }) }, "the next public copy, without the repair");
  w.put({ "c.ts": lines() }, "and one more");
  assert.throws(() => carried(w.dir, "v2.0.0", "public"), /public copy/);
});

test("a comparison that can not be made is an error, never nothing missing", (t) => {
  const w = world(t);
  assert.throws(() => carried(w.dir, "v9.9.9", "shared"), /v9\.9\.9/);
  w.git("update-ref", "refs/cleaned/v2.0.0", w.release);
  assert.throws(() => carried(w.dir, "v2.0.0", "shared"), /same commit/);
  w.git("update-ref", "-d", "refs/cleaned/v2.0.0");
  assert.throws(() => carried(w.dir, "v2.0.0", "shared"), /first cleaned copy of v2\.0\.0 was not saved/);
});

test("a release tagged a second time is compared with the copy saved for its version, never with another version's", (t) => {
  const w = world(t);
  w.git("update-ref", "-d", "refs/cleaned/v2.0.0");
  w.git("checkout", "-q", "public");
  w.git("commit", "-q", "--amend", "-m", "Vyre 2.0.1-beta.9");
  const tag = w.git("rev-parse", "HEAD");
  w.git("checkout", "-q", "shared");
  const copy = (version: string) =>
    w.git("commit-tree", `${w.base}^{tree}`, "-m", `first cleaned copy of ${version}`);
  w.git("update-ref", "refs/cleaned/earlier", copy("2.0.1-beta.8"));
  assert.throws(() => carried(w.dir, tag, "shared"), /was not saved/);
  w.git("update-ref", "refs/cleaned/the-first-tag", copy("2.0.1-beta.9"));
  assert.deepEqual(carried(w.dir, tag, "shared"), { compared: 2, missing: ["a.ts", "new.test.ts"], unclear: [] });
});

test("when git itself fails to compare, that is an error too", (t) => {
  const w = world(t);
  w.put({ "a.ts": lines({ 0: "a private name", 15: "newer work" }) }, "work goes on");
  const blob = w.git("rev-parse", "v2.0.0:a.ts");
  fs.rmSync(path.join(w.dir, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
  assert.throws(() => carried(w.dir, "v2.0.0", "shared"), /git could not compare/);
});

test("the command stops a release that would lose a repair, and lets a complete one through", (t) => {
  const w = world(t);
  const said: string[] = [];
  t.mock.method(console, "error", (l: string) => said.push(l));
  const good: string[] = [];
  t.mock.method(console, "log", (l: string) => good.push(l));
  assert.equal(main(["carried", "v2.0.0", "shared"], w.dir), 1);
  assert.match(said.join("\n"), /a\.ts/);
  w.put({ "a.ts": lines({ 0: "a private name", 10: "repaired" }), "new.test.ts": "its test\n" }, "taken over");
  assert.equal(main(["carried", "v2.0.0", "shared"], w.dir), 0);
  assert.match(good.join("\n"), /2 changed files compared/);
  w.git("merge", "-q", "-s", "ours", "--allow-unrelated-histories", "-m", "2.0.0 is taken in", "v2.0.0");
  assert.equal(main(["carried", "v2.0.0", "shared"], w.dir), 0);
  assert.match(good.at(-1) ?? "", /already taken in, not compared/);
  assert.equal(main(["carried", "v2.0.0"], w.dir), 2);
});
