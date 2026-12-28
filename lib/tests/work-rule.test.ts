import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { WORK_RULE } from "../work-rule.ts";

const read = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

test("the work rule says to finish, to take a message in the middle along, and when to end", () => {
  for (const re of [
    /until everything they asked is really done/,
    /What you say you will do next, do now/,
    /only "stop" stops you/,
    /Never repeat what just failed unchanged/,
    /another sensible way that is allowed/,
    /End only when it is done/,
    /small talk gets one short answer/,
  ])
    assert.match(WORK_RULE, re);
});

test("no line of Vyre's own tells an agent to end its turn while it still has work it can do", () => {
  for (const p of ["modules/engine/context.ts", "agent/skills/helpers-and-crews/SKILL.md", "agent/skills/working-in-vyre/SKILL.md"]) {
    const text = read(p);
    for (const m of text.matchAll(/waiting and end your turn|end your turn with one line/g))
      assert.match(text.slice(Math.max(0, m.index - 110), m.index), /nothing else is left/, `${p}: ${text.slice(m.index - 60, m.index + 40)}`);
    assert.doesNotMatch(text, /say what you started, then/, p);
  }
});
