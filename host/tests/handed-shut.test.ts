// Which facts an agent was handed bring a question before its words go to others, and what a yes covers (gateway/handed-shut.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { factsOrAll, handedShut } from "../src/gateway/handed-shut.ts";
import type { HandedFact } from "../src/gateway/handed-shut.ts";

const company = (id: string, stands: boolean): HandedFact => ({ id, thing: { type: "space", id: "spc" }, private: false, stands, text: `text of ${id}` });
const mine = (id: string, stands: boolean): HandedFact => ({ id, thing: { type: "*", id: null }, private: true, stands });
/** A guest may open neither; a colleague may open what is open to the company. */
const ask = (facts: HandedFact[], reader: "guest" | "colleague", seen: string[] = [], spoken = false) =>
  handedShut(facts, { seen, space: "spc", spoken, judge: async (t) => (reader === "colleague" && t.type === "space" ? "open" : "ask") });

test("a company fact counts for a guest only when it stands in the words, and never for a colleague", async () => {
  const facts = [company("fct_a", true), company("fct_b", false)];
  const r = await ask(facts, "guest");
  assert.equal(r.verdict, "ask");
  assert.deepEqual(r.words, ["text of fct_a"], "the question names that fact alone");
  assert.equal(r.keys.length, 1);
  assert.equal((await ask(facts, "colleague")).verdict, "open");
});

test("a private fact always counts for a guest, and for a colleague when it stands in the words; its own words are never shown", async () => {
  assert.equal((await ask([mine("fct_a", false)], "guest")).verdict, "ask");
  assert.equal((await ask([mine("fct_a", false)], "colleague")).verdict, "open");
  const r = await ask([mine("fct_a", true)], "colleague");
  assert.equal(r.verdict, "ask");
  assert.deepEqual(r.words, ["Something private from your memory"]);
});

test("a yes covers what counted, and nothing more", async () => {
  const loose = (await ask([mine("fct_a", false)], "guest")).keys;
  assert.equal((await ask([mine("fct_a", false)], "guest", loose)).verdict, "open");
  assert.equal((await ask([mine("fct_a", true)], "guest", loose)).verdict, "ask", "now the fact itself stands there");
  assert.equal((await ask([mine("fct_a", false), mine("fct_b", false)], "guest", loose)).verdict, "ask", "another fact");
  const whole = (await ask([mine("fct_a", true)], "guest")).keys;
  assert.equal((await ask([mine("fct_a", false)], "guest", whole)).verdict, "open");
  const unknown: HandedFact = { id: null, thing: { type: "*", id: null }, private: true, stands: true };
  const r = await ask([unknown], "guest");
  assert.deepEqual([r.verdict, r.keys], ["ask", []], "what is not known is asked about each time");
});

test("spoken in a huddle, only a fact that stands in the words counts", async () => {
  assert.equal((await ask([mine("fct_a", false)], "guest", [], true)).verdict, "open");
  assert.equal((await ask([mine("fct_a", true)], "guest", [], true)).verdict, "ask");
});

test("a refusal is never softened by a fact that only needs a yes", async () => {
  const r = await handedShut([company("fct_a", true), mine("fct_b", true)], { seen: [], space: "spc", spoken: false, judge: async (t) => (t.type === "*" ? "shut" : "ask") });
  assert.equal(r.verdict, "shut");
});

test("when memory can not be asked, everything counts: a guest and a colleague both wait, whatever yes was given before", async () => {
  const errors: string[] = [];
  const gone: Array<() => Promise<unknown>> = [() => Promise.reject(new Error("memory is locked")), async () => null];
  for (const answer of gone) {
    const facts = await factsOrAll(answer, (e) => errors.push(e));
    for (const reader of ["guest", "colleague"] as const) {
      const r = await ask(facts, reader, ["^handed:fact:fct_a"]);
      assert.deepEqual([r.verdict, r.keys], ["ask", []], reader);
    }
  }
  assert.deepEqual(errors, ["memory is locked", "no list of facts came back"]);
  assert.deepEqual(await factsOrAll(async () => [], () => assert.fail("nothing failed")), [], "an empty answer is an answer");
});
