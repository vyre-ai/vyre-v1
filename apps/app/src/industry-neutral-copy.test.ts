// Vyre product copy is never written for law firms (owner rule, 13 Oct). This scans the app and the UI kit for law-office words in code that is not a comment: a label such as "Named people and
// matters only" read as legal software to every other kind of team. Fixtures, samples and tests are the made-up data the screens are drawn over and are not product copy; the occupations list is a
// list of jobs people pick from and names every trade.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL(".", import.meta.url));
const UI = path.join(SRC, "..", "..", "..", "ui", "src");
/** Occupation lists name every trade, so "Attorney" sits among them on purpose. */
const LISTS = new Set(["onboarding/work-kinds.ts", "onboarding/interview.ts"]);
const LAW =
  /\b(and|or|the|your|a|per) matters?\b|\bclient files?\b|\bcase files?\b|\battorneys?\b|\bparalegals?\b|\blaw firms?\b/i;

function files(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!/^(node_modules|fixtures|testing)$/.test(e.name)) files(f, out);
    } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$|^sample|^test-/.test(e.name)) out.push(f);
  }
  return out;
}

/** Lines that are not comments and carry a law-office phrase. */
export function lawWords(text: string): { line: number; code: string }[] {
  const found: { line: number; code: string }[] = [];
  text.split("\n").forEach((l, i) => {
    if (/^\s*(\/\/|\/\*|\*)/.test(l)) return;
    const code = l.replace(/\s\/\/.*$/, "");
    if (LAW.test(code)) found.push({ line: i + 1, code: code.trim().slice(0, 90) });
  });
  return found;
}

test("the scan finds a law-office phrase in copy and skips comments", () => {
  assert.equal(lawWords('{ where: "Named people and matters only" }').length, 1);
  assert.equal(lawWords("// a lead attorney's matters").length, 0);
  assert.equal(lawWords('const a = "Named people and records only";').length, 0);
});

test("no product copy in the app or the UI kit is written for law firms", () => {
  const bad: string[] = [];
  for (const f of [...files(SRC), ...files(UI)]) {
    const rel = path.relative(SRC, f);
    if (LISTS.has(rel)) continue;
    for (const h of lawWords(fs.readFileSync(f, "utf8"))) bad.push(`${rel}:${h.line} ${h.code}`);
  }
  assert.deepEqual(bad, []);
});
