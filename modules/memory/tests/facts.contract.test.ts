// The thirty capabilities of memory against the frozen contract (ARCH 12.4): the handler table equals the manifest's capability list, each example input is a valid input,
// and every error a handler raises is one its capability declares.
import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../../generated/registry.ts";
import { handlers } from "../impl.ts";
import { asPerson, codeOf, contractErrors, harness, seedFact } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const mine = registry.capabilities.filter((c) => c.module === "memory");
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any>>;

test("the handler table holds exactly the frozen memory capabilities", () => {
  assert.equal(mine.length, 73); // 69, then memory.place.list, memory.place.archive and memory.source_removed (memory by place), before that 60, then memory.learning.today, memory.chat_learning.get and .set (learning after every turn), then memory.profile.get, .context, .move, .suggest and .add, then memory.corrections.record (lessons from corrections), then memory.hearts.learn (a heart on an answer)
  assert.deepEqual(Object.keys(h).sort(), mine.map((c) => c.name).sort());
});

test("each example input is a valid input", () => {
  for (const cap of mine) {
    assert.ok(cap.examples.length > 0, `${cap.name} has an example`);
    for (const ex of cap.examples)
      assert.deepEqual(contractErrors(cap.name, "in", ex.input), [], `${cap.name}: example ${ex.name}`);
  }
});

const respond = {
  "agents.get": () => ({ agent: { folderId: "fld_intake", ownerId: "usr_boss" } }),
  "projects.get": () => ({ project: { folderId: "fld_harlow", lead: "usr_lead" } }),
};

interface Case {
  cap: string;
  run: (hn: Harness) => Promise<unknown>;
  code: string;
}
const cases: Case[] = [
  {
    cap: "memory.propose_fact",
    code: "validation.bad_input",
    run: (hn) => h["memory.propose_fact"]!(hn.ctx, { text: " ", sourceKind: "chat", sourceRef: "t" }),
  },
  {
    cap: "memory.fact.accept",
    code: "validation.bad_input",
    run: (hn) => h["memory.fact.accept"]!(hn.ctx, { factId: "fct_none" }),
  },
  {
    cap: "memory.fact.accept",
    code: "validation.precondition_failed",
    run: (hn) => h["memory.fact.accept"]!(hn.ctx, { factId: "fct_cur" }),
  },
  {
    cap: "memory.fact.reject",
    code: "validation.bad_input",
    run: (hn) => h["memory.fact.reject"]!(hn.ctx, { factId: "fct_cur" }),
  },
  {
    cap: "memory.fact.correct",
    code: "validation.bad_input",
    run: (hn) => h["memory.fact.correct"]!(hn.ctx, { factId: "fct_cur", text: "" }),
  },
  {
    cap: "memory.fact.get",
    code: "validation.not_found",
    run: (hn) => h["memory.fact.get"]!(hn.ctx, { factId: "fct_none" }),
  },
  { cap: "memory.facts.remove", code: "validation.bad_input", run: (hn) => h["memory.facts.remove"]!(hn.ctx, {}) },
  {
    cap: "memory.facts.remove",
    code: "permission.no_grant",
    run: (hn) => h["memory.facts.remove"]!(hn.ctx, { factIds: ["fct_space"] }),
  },
  { cap: "memory.erase", code: "validation.bad_input", run: (hn) => h["memory.erase"]!(hn.ctx, {}) },
  {
    cap: "memory.erase",
    code: "permission.no_grant",
    run: (hn) => h["memory.erase"]!(asPerson(hn, { kind: "person", id: "usr_omar" }).ctx, { factIds: ["fct_cur"] }),
  },
  {
    cap: "memory.promote",
    code: "validation.bad_input",
    run: (hn) => h["memory.promote"]!(hn.ctx, { factId: "fct_cur", toLayer: "project" }),
  },
  // a fact the caller can not see is not there
  {
    cap: "memory.promote",
    code: "validation.bad_input",
    run: (hn) =>
      h["memory.promote"]!(asPerson(hn, { kind: "person", id: "usr_omar" }, { respond }).ctx, {
        factId: "fct_cur",
        toLayer: "space",
      }),
  },
  {
    cap: "memory.promotion.approve",
    code: "validation.bad_input",
    run: (hn) => h["memory.promotion.approve"]!(hn.ctx, { promotionId: "prm_none" }),
  },
  {
    cap: "memory.promotion.reject",
    code: "validation.bad_input",
    run: (hn) => h["memory.promotion.reject"]!(hn.ctx, { promotionId: "prm_none" }),
  },
  {
    cap: "memory.promotion.undo",
    code: "validation.bad_input",
    run: (hn) => h["memory.promotion.undo"]!(hn.ctx, { promotionId: "prm_none" }),
  },
  {
    cap: "memory.read_note",
    code: "validation.not_found",
    run: (hn) => h["memory.read_note"]!(hn.ctx, { noteId: "not_none" }),
  },
  {
    cap: "memory.versions",
    code: "validation.not_found",
    run: (hn) => h["memory.versions"]!(hn.ctx, { noteId: "not_none" }),
  },
  {
    cap: "memory.restore_version",
    code: "validation.not_found",
    run: (hn) => h["memory.restore_version"]!(hn.ctx, { noteId: "not_none", versionId: "ver_a" }),
  },
  {
    cap: "memory.find_by_subject",
    code: "permission.role_lacks_permission",
    run: (hn) => h["memory.find_by_subject"]!(hn.ctx, { subject: "rec_a" }),
  },
  { cap: "memory.search", code: "validation.bad_input", run: (hn) => h["memory.search"]!(hn.ctx, { q: " " }) },
  { cap: "memory.graph", code: "validation.bad_input", run: (hn) => h["memory.graph"]!(hn.ctx, { scope: "agent" }) },
  {
    cap: "memory.index_graph",
    code: "validation.bad_input",
    run: (hn) => h["memory.index_graph"]!(hn.ctx, { entity: "email", id: "x", seq: 1 }),
  },
  {
    cap: "memory.profile.move",
    code: "validation.bad_input",
    run: (hn) => h["memory.profile.move"]!(hn.ctx, { factId: "fct_none", to: "public" }),
  },
  {
    cap: "memory.profile.move",
    code: "permission.no_grant",
    run: (hn) => h["memory.profile.move"]!(hn.ctx, { factId: "fct_space", to: "public" }),
  },
  {
    cap: "memory.profile.move",
    code: "permission.no_grant",
    run: (hn) =>
      h["memory.profile.move"]!(
        harness({ raw: hn.raw, principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_dana", respond }).ctx,
        { factId: "fct_cur", to: "public" },
      ),
  },
  {
    cap: "memory.profile.suggest",
    code: "validation.bad_input",
    run: (hn) => h["memory.profile.suggest"]!(hn.ctx, {}),
  },
  {
    cap: "memory.profile.add",
    code: "validation.bad_input",
    run: (hn) => h["memory.profile.add"]!(hn.ctx, { text: " ", to: "private" }),
  },
  {
    cap: "memory.profile.add",
    code: "permission.no_grant",
    run: (hn) =>
      h["memory.profile.add"]!(
        harness({ raw: hn.raw, principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_dana", respond }).ctx,
        { text: "x", to: "public" },
      ),
  },
  {
    cap: "memory.layout.save",
    code: "validation.bad_input",
    run: (hn) => h["memory.layout.save"]!(hn.ctx, { scope: "space", positions: { n: { x: Number.NaN, y: 0 } } }),
  },
];

test("every error a handler raises is one its capability declares", async () => {
  for (const c of cases) {
    // the Space's own facts are there to read, not to change
    const hn = harness({ respond, readOnly: ["space:spc_memorytest"] });
    seedFact(hn, { id: "fct_cur", layer: "person", owner: "usr_dana", agentId: "agt_intake", text: "Dana likes tea" });
    seedFact(hn, {
      id: "fct_omar",
      layer: "person",
      owner: "usr_omar",
      agentId: "agt_intake",
      text: "Omar likes coffee",
    });
    seedFact(hn, { id: "fct_space", layer: "space", owner: "space", text: "We close at five" });
    const declared = mine.find((x) => x.name === c.cap)!.errors as readonly string[];
    await assert.rejects(
      () => c.run(hn),
      (e) => {
        assert.equal(codeOf(e), c.code, `${c.cap}`);
        assert.ok(declared.includes(codeOf(e)), `${c.cap} raised ${codeOf(e)}, which it does not declare`);
        return true;
      },
    );
  }
});

// Run on the final commit of this packet, after merging main, so the CI log lists this file as ok.
