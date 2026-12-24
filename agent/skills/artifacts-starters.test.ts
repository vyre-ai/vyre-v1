// The starter pages of the Artifacts skill: each one reaches a model with the skill, asks nothing of the internet, builds no HTML from data, and its scripts parse.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { builtinSkills } from "../../modules/agents/handlers/skills.ts";

const STARTERS = ["page", "slides", "document", "sheet", "object"].map((kind) => `starters/${kind}.html.txt`);
const MAX_BYTES = 6 * 1024;
/** PROMPT_FILES_CAP in agent/src/mcp/resources.ts: files past it are left out of a skill prompt. */
const PROMPT_CAP = 48_000;
const BANNED = [
  "fetch(",
  "innerHTML",
  "outerHTML",
  "insertAdjacentHTML",
  "document.write",
  "XMLHttpRequest",
  "WebSocket",
  "localStorage",
  "@import",
  "url(",
  "src=",
  "import(",
];
const read = (path: string): string => fs.readFileSync(new URL(`./artifacts/${path}`, import.meta.url), "utf8");
const delivered = (): Array<{ path: string; text: string }> =>
  builtinSkills().find((s) => s.name === "artifacts")?.files ?? [];

for (const path of STARTERS) {
  test(`${path}: small, closed, and it parses`, () => {
    const html = read(path);
    assert.ok(Buffer.byteLength(html) <= MAX_BYTES, `${Buffer.byteLength(html)} bytes is over ${MAX_BYTES}`);
    assert.doesNotMatch(html.replaceAll('xmlns="http://www.w3.org/2000/svg"', ""), /https?:\/\//i);
    for (const word of BANNED) assert.ok(!html.includes(word), `it has ${word}`);
    assert.match(html, /<title>[^<]+<\/title>/);
    assert.match(html, /prefers-color-scheme: ?dark/);
    assert.match(html, /width=device-width/);
    assert.match(html, /EDIT/, "the part to change is marked");
    for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g))
      assert.doesNotThrow(() => new Function(m[1] as string));
  });

  test(`${path}: comes with the skill`, () => {
    assert.equal(delivered().find((f) => f.path === path)?.text, read(path));
  });
}

test("all the files fit in a skill prompt, and SKILL.md names each starter", () => {
  assert.ok(delivered().reduce((n, f) => n + f.text.length, 0) <= PROMPT_CAP);
  const skill = read("SKILL.md");
  for (const path of STARTERS) assert.ok(skill.includes(path), path);
});
