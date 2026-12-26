// What a person says about themselves is saved at once and only for them; what an agent worked out itself is proposed; the team only on the person's word (core and guard, 26 Dec 2026).
// Every text an agent can read says the same, so no guide sends it another way.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_MD_DEFAULT, ASSISTANT_AGENT_MD } from "../lib/agent-md.ts";
import { GUIDE_MD } from "../modules/agents/projections.ts";

const file = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const TEXTS: Record<string, string> = {
  "an agent's page": AGENT_MD_DEFAULT("Ann", "drafts letters"),
  "the assistant's page": ASSISTANT_AGENT_MD("Dana’s Assistant"),
  "the guide": GUIDE_MD,
  "memory-and-people": file("agent/skills/memory-and-people/SKILL.md"),
  "working-in-vyre": file("agent/skills/working-in-vyre/SKILL.md"),
  "the memory rules of an API chat": /MEMORY_RULES =\n(.*)/.exec(file("modules/engine/session.ts"))?.[1] ?? "",
};

for (const [name, text] of Object.entries(TEXTS))
  test(`${name}: said is saved at once for them only, worked out is proposed, the team only on their word`, () => {
    assert.match(text, /about themselves or how they want things done/);
    assert.match(text, /save (it )?at once, for them only/);
    assert.match(text, /only worked out yourself/);
    assert.match(text, /propose/);
    assert.match(text, /whole team only when (the person|the asker|your owner) says so/);
  });

test("the first talk saves each answer with the tool that saves at once", () => {
  for (const p of ["focus-onboarding", "focus-onboarding-member"]) {
    const text = file(`agent/skills/${p}/SKILL.md`);
    assert.match(text, /save it at once with `memory_remember`: layer `person`/);
    assert.doesNotMatch(text, /memory_propose/);
  }
});
