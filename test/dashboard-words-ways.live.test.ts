// What an agent had read goes along with the words it writes for the Dashboard and the TV, on a real server: a suggested number and a slide are read by every member.
// Each refusal has a twin that must work, so a check that refuses everything fails here too.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { company, tool } from "./closed-words-kit.ts";
import type { Company } from "./closed-words-kit.ts";

const LIMIT = { timeout: 240_000 };
let c: Company;
before(async () => {
  c = await company();
}, { timeout: 300_000 });
after(() => c?.stop());

const suggest = (name: string, words: string): string => tool("numbers_suggest", { name, sentence: words, rule: { kind: "typed" } });
const slide = (words: string): string => tool("tv_add", { slide: { kind: "text", text: words } });
const what = async (): Promise<string> => {
  const got = `${await c.sees("usr_noah", "numbers.list", {})} ${await c.sees("usr_noah", "tv.show", {})}`;
  assert.ok(!got.includes("REFUSED"), got);
  return got;
};

test("words an agent writes without reading anything closed reach the members", LIMIT, async () => {
  const said = await c.turn(await c.chat(), suggest("visits", "A visit is a visit"), slide("Welcome all"));
  const got = await what();
  assert.ok(got.includes("A visit is a visit"), said);
  assert.ok(got.includes("Welcome all"), said);
});

test("after reading a closed task, a suggested number does not show its words to everyone", LIMIT, async () => {
  const said = await c.turn(await c.chat(), c.read, suggest("limit", "The limit is 310k"));
  assert.ok(!(await what()).includes("310k"), said);
});

test("after reading a closed task, a slide does not show its words to everyone, with no TV on", LIMIT, async () => {
  const said = await c.turn(await c.chat(), c.read, slide("Cap 310k"));
  assert.ok(!(await what()).includes("310k"), said);
});
