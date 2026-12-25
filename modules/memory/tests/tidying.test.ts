// The nightly tidying hands memories to a model and writes what it answers. The new words may come from anything it was shown, so they keep where all of it came from, and who it was kept for.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { maintain, setUpkeepModel } from "../handlers/upkeep.ts";
import type { UpkeepAction, UpkeepRequest } from "../handlers/upkeep.ts";
import { pagePut } from "../handlers/pages.ts";
import { createPage } from "../pages.ts";
import { DAY, harness, NOW, seedFact } from "../fixtures/harness.ts";

type H = ReturnType<typeof harness>;
afterEach(() => setUpkeepModel(null));
const night = (): H => harness({ admin: true, respond: { "files.write": () => ({}) } });
const fact = (h: H, id: string, text: string, from?: string): void => {
  seedFact(h, { id, layer: "space", text, kind: "decision", learnedAt: NOW - 3 * DAY });
  if (from) madeFrom(h, "fact", id, from);
};
const madeFrom = (h: H, kind: string, id: string, task: string): void =>
  void h.db.run(
    "INSERT INTO memory_read (kind, id, resource_type, resource_id, person) VALUES (?, ?, 'task', ?, 'usr_dana')",
    kind,
    id,
    task,
  );
const sources = (h: H, id: string): unknown[] =>
  h.rows("SELECT resource_id FROM memory_read WHERE id = ? ORDER BY resource_id", id).map((r) => r["resource_id"]);
const written = (h: H, text: string): Record<string, unknown> =>
  h.rows("SELECT id, audience FROM memory_facts WHERE status = 'current' AND text = ?", text)[0] ??
  assert.fail(`not written: ${text}`);
/** The model answers `act` for every group it is shown; what it was shown is given back. */
function model(act: (req: UpkeepRequest) => UpkeepAction[]): UpkeepRequest[] {
  const got: UpkeepRequest[] = [];
  setUpkeepModel(async (req) => (got.push(req), { actions: act(req), usage: { inTokens: 1, outTokens: 1 } }));
  return got;
}
const has = (req: UpkeepRequest, id: string): boolean => req.facts.some((f) => f.id === id);
const NEW = "Talks are on Monday and the limit is 343k";

const ways: Record<string, UpkeepAction> = {
  "joined with another": { type: "merge", keep: "fct_a", drop: ["fct_b"], text: NEW },
  "written new, with nothing named": { type: "create", text: NEW },
  "written new, with one named": { type: "create", text: NEW, from: ["fct_a"] },
  corrected: { type: "correct", id: "fct_a", text: NEW },
};
for (const [how, action] of Object.entries(ways))
  test(`a memory ${how} keeps the sources of all the model was shown`, async () => {
    const h = night();
    fact(h, "fct_a", "Talks are on Monday", "tsk_a");
    fact(h, "fct_b", "Walk away limit is 343k", "tsk_b");
    model(() => [action]);
    await maintain(h.ctx, {});
    assert.deepEqual(sources(h, String(written(h, NEW)["id"])), ["tsk_a", "tsk_b"]);
  });

const page = (h: H, title: string, notes: string): string => {
  const p = createPage(h.ctx, {
    title,
    kind: "topic",
    layer: "space",
    ownerRef: "spc_memorytest",
    agentId: null,
    projectId: null,
    subjectRef: null,
  } as never) as unknown as { id: string };
  h.db.run("UPDATE memory_pages SET notes = ? WHERE page_id = ?", notes, p.id);
  return p.id;
};

test("a rewritten page keeps the sources of all the model was shown, and a page it was not shown stays as it is", async () => {
  const h = night();
  fact(h, "fct_a", "Talks are on Monday", "tsk_a");
  fact(h, "fct_b", "Walk away limit is 343k", "tsk_b");
  const [closed, open] = [page(h, "Prices", "Price notes"), page(h, "Hours", "Hour notes")];
  madeFrom(h, "page", closed, "tsk_c");
  model(() => [closed, open].map((pageId) => ({ type: "tidy_page", pageId, notes: NEW })));
  await maintain(h.ctx, {});
  const notes = (id: string): unknown => h.rows("SELECT notes FROM memory_pages WHERE page_id = ?", id)[0]?.["notes"];
  assert.deepEqual([notes(closed), sources(h, closed)], [NEW, ["tsk_a", "tsk_b", "tsk_c"]]);
  assert.deepEqual([notes(open), sources(h, open)], ["Hour notes", []]);
});

test("a memory everybody may read is not shown beside a closed one, so tidying does not close it", async () => {
  const h = night();
  fact(h, "fct_open1", "The office opens at nine");
  fact(h, "fct_open2", "Invoices go out on Friday");
  fact(h, "fct_a", "Talks are on Monday", "tsk_a");
  fact(h, "fct_b", "Walk away limit is 343k", "tsk_b");
  const got = model((req) => (has(req, "fct_open1") ? [{ type: "correct", id: "fct_open1", text: "Opens at nine" }] : []));
  await maintain(h.ctx, {});
  assert.deepEqual(got.map((r) => r.facts.map((f) => f.id).sort()).sort(), [["fct_a", "fct_b"], ["fct_open1", "fct_open2"]]);
  assert.deepEqual(sources(h, String(written(h, "Opens at nine")["id"])), []);
});

test("memories kept for one channel's people are tidied on their own, and what is written from them stays theirs", async () => {
  const h = night();
  const theirs = JSON.stringify({ people: ["usr_dana"], live: "thr_closed", at: NOW - DAY });
  fact(h, "fct_open1", "The office opens at nine");
  fact(h, "fct_open2", "Invoices go out on Friday");
  for (const [id, text] of [["fct_a", "Talks are on Monday"], ["fct_b", "Walk away limit is 343k"]] as const) {
    fact(h, id, text);
    h.db.run("UPDATE memory_facts SET audience = ? WHERE id = ?", theirs, id);
  }
  const hours = page(h, "Hours", "Hour notes");
  const got = model((req) =>
    has(req, "fct_b") ? [{ type: "create", text: NEW }, { type: "tidy_page", pageId: hours, notes: NEW }] : [],
  );
  await maintain(h.ctx, {});
  assert.deepEqual(got.map((r) => r.facts.map((f) => f.id).sort()).sort(), [["fct_a", "fct_b"], ["fct_open1", "fct_open2"]]);
  assert.match(String(written(h, NEW)["audience"]), /"live":"thr_closed"/);
  assert.equal(h.rows("SELECT notes FROM memory_pages WHERE page_id = ?", hours)[0]?.["notes"], "Hour notes");
});

const notesOf = (h: H, id: string): unknown => h.rows("SELECT notes FROM memory_pages WHERE page_id = ?", id)[0]?.["notes"];
const tidyAll = (req: UpkeepRequest): UpkeepAction[] => req.pages.map((p) => ({ type: "tidy_page", pageId: p.id, notes: `${p.notes.trim()} Tidied.` }));

test("a long page and an Instructions page are left whole, and a short page is still tidied", async () => {
  const h = night();
  fact(h, "fct_a", "Talks are on Monday");
  fact(h, "fct_b", "Walk away limit is 343k");
  const long = `${"Use tabs. ".repeat(600)}Never delete invoices.`;
  const wide = `${"\u{1F4C4}".repeat(3000)} Never delete invoices.`;
  const kept = [page(h, "Rules", long), page(h, "Pictures", wide), page(h, "Instructions", "Never delete invoices.")];
  const short = page(h, "Prices", "Euros.");
  model(tidyAll);
  await maintain(h.ctx, {});
  assert.deepEqual(kept.map((id) => notesOf(h, id)), [long, wide, "Never delete invoices."]);
  assert.equal(notesOf(h, short), "Euros. Tidied.");
});

test("a page a person saves while the model reads it keeps the person's words", async () => {
  const h = night();
  fact(h, "fct_a", "Talks are on Monday");
  fact(h, "fct_b", "Walk away limit is 343k");
  const id = page(h, "Prices", "Euros.");
  setUpkeepModel(async (req) => {
    await pagePut(h.ctx, { pageId: id, notes: "Dollars." });
    return { actions: tidyAll(req), usage: { inTokens: 1, outTokens: 1 } };
  });
  await maintain(h.ctx, {});
  assert.equal(notesOf(h, id), "Dollars.");
});
