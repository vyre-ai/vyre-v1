// The rule itself, then the whole tree against one-name.baseline.json. When you reword a page, lower its count:
//   UPDATE_ONE_NAME=1 node --import tsx --test scripts/lint/one-name.test.ts    (it lowers and never raises)
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TERMS } from "../../lib/words/terms.ts";
import { appliesOneName, BASELINE, checkNewNames, checkOneName, hasReasonAndOwner, knownToday, ROOTS } from "./one-name.ts";
import { lintChanged } from "./run.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const AT = "ui/src/v2/zz/x.ts";
const words = (source: string, file = AT): number => checkOneName(file, source).length;

test("a word that must not stand on a button is found: in a string, a tag, a short label, a title and Swift", () => {
  for (const bad of [
    'yes: "Approve"', "btn('Deny', 'x')", "h(`Retry`)", '`<button class="b" data-a="x">Dismiss</button>`', '`<b>Send back</b>`',
    'label: "Confirm restart"', 'title: "Reject this change"', "`Approve: ${title}`", '`<button data-a="r">Approve on a signed-in device</button>`',
    '`<button data-a="t">Trash</button>`', 'label: "Trash it"',
  ]) assert.equal(words(bad), 1, bad);
  assert.equal(words('Button("Retry") { again() }', "apps/iphone/Vyre/A.swift"), 1);
  assert.equal(words('a("Deny"); b("Retry");'), 2, "each one counts, also two on a line");
});

test("every word the table forbids is caught", () => {
  for (const t of Object.values(TERMS)) for (const word of t.never) assert.equal(words(`\`<button>${word}</button>\``), 1, word);
});

test("right words, code words, comments, comparisons, sentences and the place called Trash are left alone", () => {
  for (const good of [
    'yes: "Allow"', 'label: "Try again"', 'data-a="retry"', 'kind: "approve"', '// was "Deny"', '/* "Retry" */', 'x(); // the "Deny" button',
    'if (word === "Deny") no();', 'case "Approve":', '"Confirm the restore to go on."', '"Accept-Ranges"', '"Confirmed"', '"Decline a call and send it to voicemail"',
    'title: "Trash"', '"Trash is empty"',
  ]) assert.equal(words(good), 0, good);
  assert.equal(words('open("https://a.example/x"); no("Deny");'), 1, "a web address does not hide the rest of its line");
});

test("an exception needs a reason and an owner on the same line", () => {
  const mark = (said: string): string => `yes: "Accept", // ${"standard-"}ok: one-name${said}`;
  assert.equal(words(mark(", the word on Google's own page, owner: people")), 0);
  for (const said of ["", ", the word on Google's own page", ", owner: people", ", because, owner:"]) assert.equal(words(mark(said)), 1, said);
  assert.equal(words(`${mark(", their word, owner: people")}\nno: "Deny"`), 1, "it covers its own line only");
  assert.equal(hasReasonAndOwner("their word, owner: people"), true);
});

test("the rule runs in run.ts, on the product and not on tests or the table itself", () => {
  const hits = lintChanged([{ file: AT, source: 'no: "Deny"' }], [AT]).filter((f) => f.rule === "one-name");
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.message, /Don't allow/);
  for (const file of ["lib/words/terms.ts", "ui/src/v2/room/a.test.ts", "modules/x/tests/a.ts", "apps/iphone/VyreTests/A.swift", "docs/a.ts"]) assert.equal(appliesOneName(file), false, file);
  for (const root of ROOTS) assert.equal(appliesOneName(`${root}/a.ts`), true, root);
});

test("a file may keep what it has today and not one more", () => {
  assert.equal(checkNewNames(AT, 'no: "Deny"', { [AT]: 1 }).length, 0);
  assert.equal(checkNewNames(AT, 'no: "Deny", yes: "Approve"', { [AT]: 1 }).length, 2);
});

function count(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const root of ROOTS) {
    assert.ok(existsSync(join(ROOT, root)), `${root} is gone: correct ROOTS in one-name.ts`);
    for (const name of readdirSync(join(ROOT, root), { recursive: true, encoding: "utf8" })) {
      const file = `${root}/${name}`;
      if (/(^|\/)(node_modules|dist|\.build)\//.test(file) || !appliesOneName(file)) continue;
      const n = checkOneName(file, readFileSync(join(ROOT, file), "utf8")).length;
      if (n > 0) out[file] = n;
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

test("no new wrong word in the product, and the old ones only go down", () => {
  const now = count();
  const base = knownToday();
  const more = Object.keys(now).filter((f) => now[f]! > (base[f] ?? 0));
  const show = more.flatMap((f) => checkOneName(f, readFileSync(join(ROOT, f), "utf8")).map((h) => `${f}:${h.line} ${h.message}`));
  assert.deepEqual(show, [], "new wrong words");
  if (process.env["UPDATE_ONE_NAME"] === "1") return writeFileSync(BASELINE, `${JSON.stringify(now, null, 2)}\n`);
  const fewer = Object.keys(base).filter((f) => (now[f] ?? 0) < base[f]!);
  assert.deepEqual(fewer, [], "well done, these have fewer: write it down with UPDATE_ONE_NAME=1 node --import tsx --test scripts/lint/one-name.test.ts");
});
