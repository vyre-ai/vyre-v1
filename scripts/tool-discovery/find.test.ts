// A person's words reach the right tool. The floor only goes up: raise it when the search gets better, and repair a miss in agent/src/tools/search-words.ts, never by rewording the request.
import test from "node:test";
import assert from "node:assert/strict";
import { score } from "./find.ts";

test("of a hundred everyday requests, the right tool is listed or in the first five found", () => {
  const s = score();
  assert.ok(s.inFirstFive >= 98, `${s.inFirstFive}/${s.asked}: ${s.misses.map((m) => m.ask).join("; ")}`);
  assert.ok(s.searchOnly >= 85, `search alone: ${s.searchOnly}/${s.asked}`);
});

test("a new agent that belongs in a project is found as one step, the one that also puts it in", () => {
  const s = score([
    ["make an agent for our newsletter and put it into the Spring campaign project", "projects_teammates_create"],
    ["hire a new assistant for this project", "projects_teammates_create"],
    ["add a new helper agent to the project team", "projects_teammates_create"],
  ]);
  assert.equal(s.searchOnly, 3, s.misses.map((m) => `${m.ask}: ${m.got.join(" ")}`).join("; "));
});
