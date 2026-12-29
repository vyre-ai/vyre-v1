// The rules made from faults that were found by hand again and again: each one stops the fault as it really stood in the code, and lets the good way through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "./v2-standard.mjs";

function rules(path: string, text: string): string[] {
  const added = text.split("\n").map((t, i) => ({ n: i + 1, text: t }));
  const ctx = { readHead: () => text, readBase: () => null, ioBaseline: new Set<string>() };
  const files = [{ path, isNew: true, deleted: false, binary: false, added, total: added.length }];
  return evaluate({ files, commits: [], ctx }).findings.map((f: { line: number; rule: string }) => `${f.line} ${f.rule}`);
}
// built from parts, so that this file does not trip its own rules
const make = "const dir = fs." + "mkdtempSync(base);";
const nap = (ms: string) => "await new Promise((r) => " + `setTimeout(r, ${ms}));`;

test("no-cut-before-hide: shortened first is stopped, in one line and in two", () => {
  const p = "modules/engine/a.ts";
  assert.deepEqual(rules(p, "const a = redact(raw.slice(0, 4000)).text;"), ["1 no-cut-before-hide"]);
  assert.deepEqual(rules(p, "const a = redact(raw.length > CAP ? raw.slice(0, CAP) : raw).text;"), ["1 no-cut-before-hide"]);
  assert.deepEqual(rules(p, "const note = c.note.trim().slice(0, 500);\nconst said = scrubText(note);"), ["2 no-cut-before-hide"]);
  assert.deepEqual(rules(p, "const a = redact(raw).text.slice(0, 300);"), []);
  assert.deepEqual(rules(p, "const clean = redact(raw).text.slice(0, 300);\nconst b = maskValue(clean);"), []);
  assert.deepEqual(rules(p, "const rest = redact(raw.slice(at)).text;"), []);
  assert.deepEqual(rules("modules/engine/tests/a.test.ts", "const a = redact(raw.slice(0, 40)).text;"), []);
});

test("no-folder-left: a test that makes a folder also removes it", () => {
  assert.deepEqual(rules("test/a.test.ts", make), ["1 no-folder-left"]);
  assert.deepEqual(rules("test/a.test.ts", `${make}\nt.after(() => fs.rmSync(dir, { recursive: true, force: true }));`), []);
  assert.deepEqual(rules("host/src/a.ts", make), []);
});

test("no-fixed-wait: a fixed wait is stopped, asking again in a loop is not", () => {
  const p = "test/a.test.ts";
  assert.deepEqual(rules(p, nap("1_500")), ["1 no-fixed-wait"]);
  assert.deepEqual(rules(p, "await " + "sleep(200);"), ["1 no-fixed-wait"]);
  assert.deepEqual(rules(p, nap("0")), []);
  assert.deepEqual(rules(p, `for (let i = 0; i < 100; i++) ${nap("100")}`), []);
  assert.deepEqual(rules(p, `  for (let i = 0; i < 100; i++) {\n    if (is()) return;\n    ${nap("100")}\n  }`), []);
  assert.deepEqual(rules(p, `  for (const x of list) {\n    use(x);\n  }\n  ${nap("100")}`), ["4 no-fixed-wait"], "a loop that is over does not count");
  assert.deepEqual(rules("ui/src/v2/room/a.ts", nap("100")).includes("1 no-fixed-wait"), false);
  assert.deepEqual(rules(p, `${nap("300")} ${"// standard-" + "ok: nothing may arrive in this time"}`), []);
});

test("all-line-breaks: words made one line for an agent lose every kind of line break", () => {
  const p = "modules/engine/a.ts";
  for (const few of ['s.replace(/\\n/g, " ")', 's.replace(/[\\r\\n]+/g, " ")', 's.replace(/\\r?\\n/g, " ")', 's.replaceAll("\\n", " ")']) assert.deepEqual(rules(p, `const a = ${few};`), ["1 all-line-breaks"], few);
  assert.deepEqual(rules(p, 'const a = cutHidden(s).replace(/\\n/g, " ");'), []);
  assert.deepEqual(rules(p, 'const a = s.replace(/[\\u0000-\\u001f\\u2028\\u2029]+/g, " ");'), []);
  assert.deepEqual(rules(p, 'const a = s.replace(/\\n/g, "\\n  ");'), []);
  assert.deepEqual(rules("modules/calendar/a.ts", 'const a = s.replace(/\\n/g, " ");'), []);
});

test("no-bare-number: a number that must not be there is looked for as a whole number", () => {
  const p = "test/a.test.ts";
  const has = (n: string) => `.includes("${n}")`;
  assert.deepEqual(rules(p, `assert.ok(!notes[0]!${has("4100")});`), ["1 no-bare-number"]);
  assert.deepEqual(rules(p, `assert.equal(all.some((m) => JSON.stringify(m)${has("4471")}), false, "nowhere");`), ["1 no-bare-number"]);
  assert.deepEqual(rules(p, "assert.doesNotMatch(said, " + "/4100/);"), ["1 no-bare-number"]);
  assert.deepEqual(rules(p, `assert.ok(said${has("4100")});`), [], "that it is there can not be right by chance");
  assert.deepEqual(rules(p, "assert.doesNotMatch(said, /\\b4100\\b/);"), []);
  assert.deepEqual(rules(p, `assert.ok(!said${has("4100 euro")});`), []);
});
