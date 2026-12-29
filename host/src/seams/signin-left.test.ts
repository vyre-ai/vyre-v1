// The clean start of sign-in files a crash left behind (signin-left.ts): the Vault is asked before anything goes, a file it can not judge waits and is asked about again, and no value reaches the log.
import test from "node:test";
import assert from "node:assert/strict";
import { createLeftSignins } from "./signin-left.ts";

const SECRET = "codex-access-LEFT-0123456789"; // secret-scan: fake
function rig(answers: Array<{ clear: boolean; reason: string } | Error>) {
  const logs: Array<[number, string, Record<string, unknown>]> = [];
  const seen = { looks: 0, asked: 0, there: true };
  const left = createLeftSignins({
    find: () => {
      seen.looks++;
      if (!seen.there) return [];
      return [{ person: "usr_dana", files: { ".codex/auth.json": SECRET }, clear: () => !(seen.there = false) }];
    },
    ask: async () => {
      seen.asked++;
      const a = answers.shift()!;
      if (a instanceof Error) throw a;
      return a;
    },
    log: (level, msg, attrs) => void logs.push([level, msg, attrs]),
  });
  return { left, logs, seen };
}
const locked = Object.assign(new Error(SECRET), { error: { code: "auth.unauthenticated" } });

test("while the person's Vault is closed the file waits, said once; when they are back it goes, and nobody looks again", async () => {
  const r = rig([locked, locked, { clear: true, reason: "refreshed" }]);
  await r.left.run();
  await r.left.run();
  assert.equal(r.seen.there, true, "not cleared without an answer");
  await r.left.run();
  assert.equal(r.seen.there, false);
  await r.left.run();
  assert.deepEqual([r.seen.looks, r.seen.asked], [3, 3]);
  const about = { personId: "usr_dana", files: [".codex/auth.json"] };
  assert.deepEqual(
    r.logs.map(([, , a]) => a),
    [
      { ...about, reason: "auth.unauthenticated" },
      { ...about, reason: "refreshed" },
    ],
  );
  assert.equal(JSON.stringify(r.logs).includes(SECRET), false);
});

test("the Vault says a file must stay: it stays", async () => {
  const r = rig([{ clear: false, reason: "names_no_account" }]);
  await r.left.run();
  assert.equal(r.seen.there, true);
});

test("two looks at once ask only once", async () => {
  const r = rig([{ clear: true, reason: "older" }]);
  await Promise.all([r.left.run(), r.left.run()]);
  assert.equal(r.seen.asked, 1);
});
