// Which facts memory handed to an agent is kept for the chat, so that a later write can be compared with them (host/src/daemon/daemon.ts, carriedWordsShut).
import test from "node:test";
import assert from "node:assert/strict";
import { handedIn, keepHanded } from "../../../host/src/seams/answer-kept.ts";
import { handlers } from "../handlers/index.ts";
import { handedWords } from "../handed-words.ts";
import { asPerson, harness, seedFact } from "../fixtures/harness.ts";

const AGENT = "agt_intake", DANA = "usr_dana";
const PRICE = "The price for Zebrafish Corp is 4711 dollars";
type Run = (ctx: unknown, input: unknown) => Promise<unknown>;
const run = (cap: string, ctx: unknown, input: unknown) => (handlers as unknown as Record<string, Run>)[cap]!(ctx, input);

/** A chat of Dana's with an agent in it, as the agent. */
function agentIn(thread: string) {
  const h = harness({ principal: { kind: "agent", id: AGENT } } as never);
  Object.assign(h.ctx, { actingFor: DANA, thread });
  return h;
}

test("the facts put in front of a turn are kept as handed over", async () => {
  const h = harness();
  seedFact(h, { id: "fct_price", layer: "space", text: PRICE });
  seedFact(h, { id: "fct_other", layer: "space", text: "The office cat is called Miso" });
  await run("memory.pointer", h.ctx, { agentId: AGENT, threadId: "thr_h1", text: "What is the price for Zebrafish Corp?" });
  assert.deepEqual(handedIn("thr_h1", AGENT), ["fct_price"]);
});

test("a fact the agent looks up is handed over, also when its question holds most of the words", async () => {
  const h = agentIn("thr_h2");
  seedFact(h, { id: "fct_price", layer: "space", text: PRICE });
  await run("memory.fact.get", h.ctx, { factId: "fct_price" });
  assert.deepEqual(handedIn("thr_h2", AGENT), ["fct_price"]);
  const s = agentIn("thr_h3");
  seedFact(s, { id: "fct_price", layer: "space", text: PRICE });
  await run("memory.search", s.ctx, { q: "price for Zebrafish Corp dollars", agentId: AGENT });
  assert.deepEqual(handedIn("thr_h3", AGENT), ["fct_price"]);
});

test("a fact the agent saves itself was not handed to it", async () => {
  const h = agentIn("thr_h4");
  await run("memory.remember", h.ctx, { text: PRICE, agentId: AGENT, threadId: "thr_h4" });
  assert.deepEqual(handedIn("thr_h4", AGENT), []);
});

test("a person who reads their memory is handed nothing", async () => {
  const h = harness();
  seedFact(h, { id: "fct_price", layer: "space", text: PRICE });
  await run("memory.fact.get", h.ctx, { factId: "fct_price", threadId: "thr_h5" });
  assert.deepEqual(handedIn("thr_h5", AGENT), []);
});

/** What the door hears about each fact of a chat, by id, when the agent writes these words for this person. */
async function heard(thread: string, words: string, ctx: Parameters<typeof handedWords>[0]) {
  const facts = await handedWords(ctx, { place: thread, agent: AGENT, input: { body: words } });
  return Object.fromEntries(facts.map((f) => [f.id, f]));
}

test("each fact comes with who may open it, whether it stands in the words, and its text unless it is private", async () => {
  const h = harness({ respond: { "agents.get": () => ({ agent: { folderId: "fld_intake" } }) } });
  seedFact(h, { id: "fct_company", layer: "space", text: PRICE });
  seedFact(h, { id: "fct_mine", layer: "person", text: "Dana moves to Porto in the spring" });
  seedFact(h, { id: "fct_agent", layer: "agent", agentId: AGENT, text: "Refunds above 500 dollars need a second approver" });
  seedFact(h, { id: "fct_project", layer: "project", projectId: "prj_harlow", text: "Harlow is handed over on a Friday evening" });
  keepHanded({ thread: "thr_h6", agent: AGENT, asker: DANA }, ["fct_company", "fct_mine", "fct_agent", "fct_project"]);
  const f = await heard("thr_h6", "<p>You pay 4711 from May.</p>", h.ctx);
  assert.deepEqual(f["fct_company"], { id: "fct_company", thing: { type: "space", id: h.ctx.space }, private: false, stands: true, text: PRICE });
  assert.deepEqual(f["fct_mine"], { id: "fct_mine", thing: { type: "*", id: null }, private: true, stands: false });
  assert.deepEqual([f["fct_agent"]!.thing, f["fct_agent"]!.stands], [{ type: "folder", id: "fld_intake" }, false], "as open as the folder of the agent, not as its own profile");
  assert.deepEqual(f["fct_project"]!.thing, { type: "project", id: "prj_harlow" });
  assert.equal((await heard("thr_h6", "Dana moves to Porto in the spring", h.ctx))["fct_mine"]!.stands, true);
});

test("a fact that is gone, or that the person can not open, counts as standing in any words", async () => {
  const h = harness();
  seedFact(h, { id: "fct_mine", layer: "person", text: "Dana moves to Porto in the spring" });
  keepHanded({ thread: "thr_h7", agent: AGENT, asker: DANA }, ["fct_mine", "fct_gone"]);
  const maya = asPerson(h, { kind: "person", id: "usr_maya" } as never);
  const f = await heard("thr_h7", "We are open on Monday", maya.ctx);
  for (const id of ["fct_mine", "fct_gone"]) assert.deepEqual(f[id], { id, thing: { type: "*", id: null }, private: true, stands: true }, id);
});

test("when what is handed on can not be read, every fact counts as standing in it", async () => {
  const h = harness();
  seedFact(h, { id: "fct_company", layer: "space", text: PRICE });
  keepHanded({ thread: "thr_h8", agent: AGENT, asker: DANA }, ["fct_company"]);
  const [f] = await handedWords(h.ctx, { place: "thr_h8", agent: AGENT, input: { fileId: "fil_a" }, unread: true });
  assert.equal(f?.stands, true);
});
