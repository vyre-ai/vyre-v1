// The four tiles beside a chat: a number that was not measured is not there, and nothing is said in its place.
import test from "node:test";
import assert from "node:assert/strict";
import { instrumentPage, instrumentTiles, type Figures } from "./instruments.ts";
import { textOf, walk, type VNode } from "./vnode.ts";

const NONE: Figures = { agents: [], accounts: [], othersBusy: [], computers: [] };
const names = (id: string): string => ({ a: "Mira", b: "Otto" })[id] ?? "An agent";
const tiles = (n: VNode | null): string[] => {
  const out: string[] = [];
  if (n) walk(n, (v) => { if (v.act === "instrument") out.push(v.data!["id"]!); });
  return out;
};
const said = (n: VNode | null): string => (n ? textOf(n) : "");

test("with nothing measured there are no tiles at all", () => {
  assert.equal(instrumentTiles(undefined, "a"), null);
  assert.equal(instrumentTiles(NONE, "a"), null);
  assert.equal(instrumentTiles({ ...NONE, agents: [{ agentId: "a" }] }, "a"), null);
});

test("each tile shows its measured number and is left out without one", () => {
  const f: Figures = {
    agents: [{ agentId: "a", speed: 118, context: { used: 90_000, window: 200_000 } }],
    speeds: [90, 118],
    accounts: [{ name: "Claude Max", provider: "anthropic", agentIds: ["a"], session: { pct: 41 } }],
    othersBusy: [],
    computers: [{ machineId: "space", name: "Acme server", cpuPct: 47.4, memUsedBytes: 61, memBytes: 100 }],
  };
  const t = instrumentTiles(f, "a");
  assert.deepEqual(tiles(t), ["speed", "context", "accounts", "computers"]);
  for (const word of ["118tokens/s", "45%full", "Claude Max41%", "Acme server47%"]) assert.ok(said(t).includes(word), word);
  assert.deepEqual(tiles(instrumentTiles({ ...NONE, computers: f.computers }, "a")), ["computers"]);
});

test("nothing is called quiet: without a speed now the last measured step is shown as that", () => {
  const t = instrumentTiles({ ...NONE, agents: [{ agentId: "a" }], speeds: [90, 72] }, "a");
  assert.ok(said(t).includes("72tokens/s, last step"));
  assert.ok(!said(t).includes("Quiet"));
});

test("an account that reports no share shows its name, a key shows what was spent, another person's is only busy", () => {
  const f: Figures = {
    ...NONE,
    accounts: [
      { name: "ChatGPT Plus", provider: "openai", agentIds: ["a"] },
      { name: "OpenRouter key", provider: "openrouter", agentIds: ["b"], costMicros: 420_000 },
    ],
    othersBusy: ["c"],
  };
  const tile = said(instrumentTiles(f, "a"));
  assert.ok(tile.includes("ChatGPT Plus") && tile.includes("$0.42") && !tile.includes("%"));
  const page = said(instrumentPage("accounts", f, names, 0));
  assert.ok(page.includes("Somebody else's account is busy"));
  assert.ok(!page.includes("%"));
});

test("a page has what was measured and no part for what was not", () => {
  const f: Figures = {
    ...NONE,
    agents: [{ agentId: "a", speed: 118, model: "claude-opus-5-6", firstWordMs: 1200 }, { agentId: "b", model: "gpt" }],
    computers: [{ machineId: "m", name: "Your Mac", cpuPct: 54, memUsedBytes: 38, memBytes: 100, diskPct: 61, cpuTrail: [10, 54] }],
  };
  const speed = said(instrumentPage("speed", f, names, 0));
  for (const word of ["118", "tokens a second", "1.2 s", "to the first word", "Mira"]) assert.ok(speed.includes(word), word);
  assert.ok(!speed.includes("tokens written") && !speed.includes("Where the time went"));
  const comp = instrumentPage("computers", f, names, 0);
  for (const word of ["54%", "of the processor", "38%", "of the memory", "61%", "of the disk", "Processor, last hour"]) assert.ok(said(comp).includes(word), word);
  assert.ok(!said(instrumentPage("computers", { ...NONE, computers: [{ machineId: "m", name: "Box", cpuPct: 1, memUsedBytes: 1, memBytes: 2 }] }, names, 0)).includes("disk"));
  assert.equal(instrumentPage("context", f, names, 0), null);
});

test("the Context page never says a figure is an estimate", () => {
  const page = said(instrumentPage("context", { ...NONE, agents: [{ agentId: "a", context: { used: 90_000, window: 200_000, approximate: true } }] }, names, 0));
  assert.ok(page.includes("45% full"));
  assert.ok(!/about/i.test(page), page);
});
