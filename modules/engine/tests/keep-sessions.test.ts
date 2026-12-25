// Claude's copy of a chat stays as long as the Vyre chat, and goes when that is gone (modules/engine/keep-sessions.ts).
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { forgetDone, removeGoneSessions } from "../keep-sessions.ts";

const HERE = "11111111-1111-4111-8111-111111111111";
const GONE = "22222222-2222-4222-8222-222222222222";
const daysAgo = (n: number): Date => new Date(Date.now() - n * 24 * 3600 * 1000);
function world(): { home: string; put(rel: string, days?: number): string; end(): void } {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-keep-")));
  forgetDone();
  return {
    home,
    put(rel, days = 60) {
      const p = path.join(home, ".claude", rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, "x");
      fs.utimesSync(p, daysAgo(days), daysAgo(days));
      return p;
    },
    end: () => fs.rmSync(home, { recursive: true, force: true }),
  };
}

test("the old copy of a chat Vyre no longer has goes, with what Claude kept beside it; a chat Vyre still has keeps everything", () => {
  const w = world();
  const stays = [
    `projects/-w/${HERE}.jsonl`,
    `projects/-w/${HERE}/tool-results/r.txt`,
    `file-history/${HERE}/a@v1`,
    `todos/${HERE}-agent-${HERE}.json`,
  ];
  const goes = [
    `projects/-w/${GONE}.jsonl`,
    `projects/-w/${GONE}/tool-results/r.txt`,
    `file-history/${GONE}/a@v1`,
    `todos/${GONE}-agent-${GONE}.json`,
  ];
  const at = (rels: string[]): string[] => rels.map((r) => w.put(r));
  const [kept, gone] = [at(stays), at(goes)];
  for (const d of [`projects/-w/${GONE}`, `file-history/${GONE}`, `projects/-w/${HERE}`, `file-history/${HERE}`])
    fs.utimesSync(path.join(w.home, ".claude", d), daysAgo(60), daysAgo(60));
  removeGoneSessions(w.home, Date.now(), () => [HERE]);
  assert.deepEqual(
    kept.map((p) => fs.existsSync(p)),
    [true, true, true, true],
  );
  assert.deepEqual(
    gone.map((p) => fs.existsSync(p)),
    [false, false, false, false],
  );
  w.end();
});

test("a young copy stays, and so does everything that is not named after a chat", () => {
  const w = world();
  const all = [
    w.put(`projects/-w/${GONE}.jsonl`, 29),
    w.put("projects/-w/memory/MEMORY.md"),
    w.put("settings.json"),
    w.put(`skills/${GONE}/SKILL.md`),
  ];
  removeGoneSessions(w.home, Date.now(), () => []);
  assert.deepEqual(
    all.map((p) => fs.existsSync(p)),
    [true, true, true, true],
  );
  w.end();
});

test("a link is never followed", () => {
  const w = world();
  const outside = path.join(w.home, "outside");
  fs.mkdirSync(path.join(outside, "-w"), { recursive: true });
  const files = [path.join(outside, `${GONE}.jsonl`), path.join(outside, "-w", `${GONE}.jsonl`)];
  for (const f of files) {
    fs.writeFileSync(f, "x");
    fs.utimesSync(f, daysAgo(60), daysAgo(60));
  }
  w.put(`projects/-w/${HERE}.jsonl`);
  fs.symlinkSync(outside, path.join(w.home, ".claude", "projects", "-x"));
  fs.symlinkSync(outside, path.join(w.home, ".claude", "file-history"));
  const link = path.join(w.home, ".claude", "projects", "-w", GONE);
  fs.symlinkSync(outside, link);
  fs.lutimesSync(link, daysAgo(60), daysAgo(60));
  removeGoneSessions(w.home, Date.now(), () => [HERE]);
  assert.deepEqual(
    files.map((p) => fs.existsSync(p)),
    [true, true],
  );
  w.end();
});

/** Run the removal while the agent swaps `folder` for a link to somebody else's folder, at the moment `call` first meets a name that ends in `at`. */
function swapped(
  t: TestContext,
  w: ReturnType<typeof world>,
  folder: string,
  call: "lstatSync" | "openSync",
  at: string,
): string {
  const outside = path.join(w.home, "outside");
  const theirs = path.join(outside, `${GONE}.jsonl`);
  fs.mkdirSync(outside);
  fs.writeFileSync(theirs, "x");
  fs.utimesSync(theirs, daysAgo(60), daysAgo(60));
  const real = fs[call] as (...a: unknown[]) => unknown;
  let done = false;
  t.mock.method(fs, call, (...a: unknown[]) => {
    if (!done && String(a[0]).endsWith(at)) {
      done = true;
      fs.renameSync(folder, `${folder}-hid`);
      fs.symlinkSync(outside, folder);
    }
    return real(...a);
  });
  removeGoneSessions(w.home, Date.now(), () => [HERE]);
  assert.ok(done, "the swap happened in the middle");
  return theirs;
}

test("a folder the agent swaps for a link in the middle of the removal costs nobody else a file", (t) => {
  const w = world();
  const mine = w.put(`projects/-w/${GONE}.jsonl`);
  const theirs = swapped(t, w, path.dirname(mine), "lstatSync", `${GONE}.jsonl`);
  assert.ok(fs.existsSync(theirs), "somebody else's file stays");
  assert.deepEqual(fs.readdirSync(`${path.dirname(mine)}-hid`), [], "the old copy itself went");
  w.end();
});

test("the same inside the folder of a chat that goes", (t) => {
  const w = world();
  const inner = path.dirname(w.put(`file-history/${GONE}/deep/a@v1`));
  fs.utimesSync(path.dirname(inner), daysAgo(60), daysAgo(60));
  assert.ok(fs.existsSync(swapped(t, w, inner, "openSync", "/deep")), "somebody else's file stays");
  w.end();
});

test("it looks once a day in a home, and a home without Claude is left as it is", () => {
  const w = world();
  let asked = 0;
  const ids = (): string[] => {
    asked += 1;
    return [];
  };
  removeGoneSessions(w.home, Date.now(), ids);
  assert.equal(asked, 0);
  assert.deepEqual(fs.readdirSync(w.home), []);
  forgetDone();
  w.put(`projects/-w/${HERE}.jsonl`, 1);
  removeGoneSessions(w.home, Date.now(), ids);
  removeGoneSessions(w.home, Date.now(), ids);
  assert.equal(asked, 1);
  w.end();
});

test("when Vyre's list can not be read nothing is removed, it is said, and the reply goes on", () => {
  const w = world();
  const file = w.put(`projects/-w/${GONE}.jsonl`);
  const said: string[] = [];
  removeGoneSessions(
    w.home,
    Date.now(),
    () => {
      throw new Error("the list is not readable");
    },
    (l) => said.push(l),
  );
  assert.equal(fs.existsSync(file), true);
  assert.equal(said.length, 1);
  w.end();
});
