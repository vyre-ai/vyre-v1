// A fresh start, the files half: in doubt a file is kept. Only the agent's own setup and notes go with it.
import test from "node:test";
import assert from "node:assert/strict";
import { goesWithAgent } from "../handlers/fresh-start.ts";

test("only the agent's own setup and notes go, everything else comes along", () => {
  // path, a person wrote a version, versions, goes
  const cases: [string, boolean, number, boolean][] = [
    ["AGENT.md", true, 3, true],
    ["agent.toml", false, 1, true],
    ["CLAUDE.md", false, 2, true],
    ["CLAUDE.md", true, 2, false],
    [".vyre/state.json", true, 1, true],
    ["memory/MAP.md", true, 1, true],
    ["memory/MAP.md", true, 2, false],
    ["memory/clients.md", false, 4, true],
    ["memory/clients.md", true, 4, false],
    ["logs/today.md", false, 1, true],
    ["skills/offer/SKILL.md", true, 1, false],
    ["work/offer.md", false, 1, false],
    ["knowledge/prices.pdf", false, 1, false],
    ["report.md", false, 1, false],
    ["Clients/AGENT.md", false, 1, false],
    ["Clients/memory/list.md", false, 1, false],
  ];
  for (const [path, byPerson, versions, goes] of cases)
    assert.equal(
      goesWithAgent(path, byPerson, versions),
      goes,
      `${path}, ${byPerson ? "by a person" : "by an agent"}, ${versions}`,
    );
});
