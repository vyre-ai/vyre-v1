// No screen code spells out a fact. A number with a unit that stands in the code ("214 files", "96 GB free", "1 min ago") was read from nothing: a real person met one of these for a file of their own (25 Dec).
// Names are watched by names-source.test.ts, dead ends by no-dead-ends.test.ts. This one reads numbers, sizes, clock times and prices in the words a screen draws.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { KNOWN, LIMITS } from "./harness/facts-known.ts";

const ROOTS = ["./", "../../../apps/app/src/v2/"].map((r) => fileURLToPath(new URL(r, import.meta.url)));
const NOT_A_SCREEN = /((^|\/)tests?\/|\.test\.tsx?$|sample[^/]*\.ts$|demo[^/]*\.ts$|harness\/|demo\/|fixtures|rig\.ts|testkit\.ts|fakedom\.ts)/;

/** Something counted, measured, timed or priced, spelled out in digits. */
const FACT = new RegExp(
  [
    String.raw`(?<![\w$#{.:-])\d[\d,.]*\s?(?:(?:[a-z]+\s)?(?:files?|folders?|pages?|people|agents?|tasks?|rows?|records?|messages?|emails?|words|lines|slides?|sheets?|acts?|actions?|events?|keys?|cores|clinics|seats|loops|projects?|replies|members?|servers?|computers?)|KB|MB|GB|TB|seconds?|sec|min|mins|minutes?|hours?|days?|weeks?|months?|years?)\b`,
    String.raw`(?<![\w$#{.:-])\d[\d,.]*% (?:free|full|used|done|of)\b`,
    String.raw`\b(?:at|since|before|until|today|yesterday),? \d{1,2}:\d{2}\b`,
    String.raw`(?<!\$)\$\d[\d,.]*\b(?!\})`,
    String.raw`\b\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December)\b`,
  ].join("|"),
  "gi",
);

/** The words between quotes in a piece of code: comments out, and what is filled in at run time (${...}) out. */
function wordsIn(code: string): Array<{ line: number; text: string }> {
  const out: Array<{ line: number; text: string }> = [];
  let line = 1;
  const read = (from: number, end: string | null): number => {
    let i = from;
    while (i < code.length) {
      const c = code.charAt(i);
      if (end !== null && c === end) return i + 1;
      if (c === "/" && code[i + 1] === "/") {
        while (i < code.length && code[i] !== "\n") i++;
        continue;
      }
      if (c === "/" && code[i + 1] === "*") {
        const close = code.indexOf("*/", i + 2);
        const to = close < 0 ? code.length : close + 2;
        line += code.slice(i, to).split("\n").length - 1;
        i = to;
        continue;
      }
      if (c === "/" && /(?:^|[=(,:;!&|?{}[+]|return|=>)\s*$/.test(code.slice(Math.max(0, i - 12), i))) {
        const m = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/.exec(code.slice(i, i + 4000));
        if (m) {
          i += m[0].length;
          continue;
        }
      }
      if (c === "{") {
        i = read(i + 1, "}");
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        const at = line;
        let text = "";
        i++;
        while (i < code.length && code[i] !== c) {
          if (code[i] === "\\") {
            text += code[i + 1] ?? "";
            i += 2;
          } else if (c === "`" && code[i] === "$" && code[i + 1] === "{") {
            text += "\u0001";
            i = read(i + 2, "}");
          } else {
            if (code[i] === "\n") line++;
            text += code.charAt(i++);
          }
        }
        i++;
        out.push({ line: at, text });
        continue;
      }
      if (c === "\n") line++;
      i++;
    }
    return i;
  };
  read(0, null);
  return out;
}

/** What a person would read of it: no tags with their styles and sizes. */
const seen = (text: string): string => text.replace(/<[^>]*>/g, " ").replace(/<[^>]*$/, " ").replace(/^[^<]*="[^<]*?>/, " ");

// A lone "$1" is the put-back of a text replacement, not a price.
const factsIn = (code: string): Array<{ line: number; fact: string }> =>
  wordsIn(code).flatMap(({ line, text }) => [...seen(text).matchAll(FACT)].map((m) => ({ line, fact: m[0].trim() })).filter((x) => !/^\$\d$/.test(x.fact)));

const all = (): Map<string, Array<{ line: number; fact: string }>> => {
  const out = new Map<string, Array<{ line: number; fact: string }>>();
  for (const root of ROOTS)
    for (const f of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(f) || NOT_A_SCREEN.test(f)) continue;
      const facts = factsIn(readFileSync(join(root, f), "utf8"));
      if (facts.length) out.set(f, facts);
    }
  return out;
};

test("a number that was read from nothing is found, and what is no fact is left alone", () => {
  const facts = (code: string): string[] => factsIn(code).map((x) => x.fact);
  assert.deepEqual(facts("const a = `<p>It is an archive of 214 files, ${size}.</p>`;"), ["214 files"]);
  assert.deepEqual(facts('const a = "96 GB free, since 14:02, for $600";'), ["96 GB", "since 14:02", "$600"]);
  assert.deepEqual(facts("const a = `${n} files`; // 214 files\n/* 96 GB */ const r = /3 days/;"), []);
  assert.deepEqual(facts('const a = `<i style="width:3px;height:40px" title="x"></i>`;'), []);
});

test("no screen spells out a new number, size, time or price", () => {
  const fresh: string[] = [];
  for (const [file, facts] of all()) {
    const known = new Set([...(LIMITS[file] ?? []), ...(KNOWN[file] ?? [])]);
    for (const { line, fact } of facts) if (!known.has(fact)) fresh.push(`${file}:${line} says "${fact}"`);
  }
  assert.deepEqual(fresh, [], "read it from the company's own data, or leave it out; a limit the server really keeps goes in LIMITS in facts-known.ts, with where it is kept");
});
