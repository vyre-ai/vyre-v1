// Goals and projects in top search: neither is in the shared index. search.query asks goals.list and projects.list as the asker, so the owning modules' own rules decide what a person finds, and a provider that fails changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { query } from "../handlers/query.ts";
import { contractErrors, harness } from "../fixtures/harness.ts";

const goals = [
  { id: "gol_one", title: "Launch the Q1 webinar", status: "on_track", updatedAt: 5 },
  { id: "gol_two", title: "Cut support wait times", status: "at_risk", updatedAt: 6 },
];
const projects = [
  { projectId: "prj_a", title: "Webinar series", summary: "Four sessions in Q1" },
  { projectId: "prj_b", title: "Website", summary: "New pricing page" },
];
const respond = {
  "goals.list": () => ({ goals }),
  "projects.list": () => ({ projects }),
};

test("a goal and a project are found by their words, with links that open them", async () => {
  const h = harness({ respond });
  const out = await query(h.ctx, { q: "webinar" });
  assert.deepEqual(
    out.hits.map((x) => [x.kind, x.id, x.link]),
    [
      ["goal", "gol_one", "vyre://goal/gol_one"],
      ["project", "prj_a", "vyre://project/prj_a"],
    ],
  );
  assert.deepEqual(contractErrors("search.query", "out", out), []);
  assert.equal(out.hits[1]!.snippet, "Four sessions in Q1");
});

test("every typed word must be in the title or the summary", async () => {
  const h = harness({ respond });
  assert.deepEqual((await query(h.ctx, { q: "pricing website" })).hits.map((x) => x.id), ["prj_b"]);
  assert.deepEqual((await query(h.ctx, { q: "webinar pricing" })).hits, []);
});

test("types narrows to goals or to projects", async () => {
  const h = harness({ respond });
  assert.deepEqual((await query(h.ctx, { q: "webinar", types: ["goal"] })).hits.map((x) => x.kind), ["goal"]);
  assert.deepEqual((await query(h.ctx, { q: "webinar", types: ["project"] })).hits.map((x) => x.kind), ["project"]);
  assert.deepEqual((await query(h.ctx, { q: "webinar", types: ["chat"] })).hits, []);
});

test("a module that cannot answer leaves the rest as it was", async () => {
  const h = harness({
    respond: {
      "goals.list": () => {
        throw new Error("goals are down");
      },
      "projects.list": () => ({ projects }),
    },
  });
  assert.deepEqual((await query(h.ctx, { q: "webinar" })).hits.map((x) => x.id), ["prj_a"]);
});
