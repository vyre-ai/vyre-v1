// An import a person started holds the whole file, also the parts hidden from AI, so no agent may look into it or finish it (Redaction for AI). One an agent started stays its own.
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness } from "../fixtures/harness.ts";
import { CSV, MAPPING, run, stage } from "../fixtures/seed.ts";

const AGENT = { kind: "agent", id: "agt_intake" } as const;
const refusedAs = (reason: string) => (e: unknown): boolean => {
  assert.equal((e as { error?: { details?: { reason?: string } } }).error?.details?.reason, reason, codeOf(e));
  return true;
};

test("an agent may not preview, reread or commit an import a person started, whoever it works for", async () => {
  const h = harness();
  const id = await stage(h);
  const plan = await run(h, "import.preview", { importId: id, type: "contact", mapping: MAPPING });
  const seen = h.calls.length;
  const byOrigin = { ...h.ctx, origin: "agent" } as typeof h.ctx;
  for (const ctx of [h.as(AGENT, h.ctx.principal.id), byOrigin]) {
    await assert.rejects(run(h, "import.preview", { importId: id, type: "contact", mapping: MAPPING }, ctx), refusedAs("started_by_person"));
    await assert.rejects(run(h, "import.commit", { importId: id, previewToken: plan.previewToken }, ctx), refusedAs("started_by_person"));
  }
  for (const ctx of [h.as(AGENT, h.ctx.principal.id), byOrigin]) {
    const got = await run(h, "import.get", { importId: id }, ctx);
    assert.equal(got.import.planned, undefined, "no rows of the file either");
  }
  assert.ok((await run(h, "import.get", { importId: id })).import.planned, "the person still sees them");
  assert.ok(!h.calls.slice(seen).some((c) => c.cap === "records.bulk_upsert"), "nothing was written");
  await run(h, "import.commit", { importId: id, previewToken: plan.previewToken });
  assert.equal(h.world.store.get("contact")?.length, 3, "the person can still finish it");
});

test("an agent works on with an import it started", async () => {
  const h = harness();
  const ctx = h.as(AGENT, h.ctx.principal.id);
  const { importId } = await run(h, "import.parse_csv", { text: CSV }, ctx);
  assert.equal((await run(h, "import.preview", { importId, type: "contact", mapping: MAPPING }, ctx)).creates, 3);
});

test("an agent is not shown which rows went wrong in an import a person started: the reason can quote the row", async () => {
  const h = harness();
  const errorsOf = async (importId: string, ctx = h.ctx): Promise<unknown> => (await run(h, "import.get", { importId }, ctx)).import.errors;
  const failed = async (ctx = h.ctx): Promise<string> => {
    const { importId } = await run(h, "import.parse_csv", { text: CSV.replace("ada@example.com", "ada-private-word") }, ctx);
    const { previewToken } = await run(h, "import.preview", { importId, type: "contact", mapping: MAPPING }, ctx);
    await run(h, "import.commit", { importId, previewToken }, ctx);
    return importId;
  };
  const agent = h.as(AGENT, h.ctx.principal.id);
  const mine = await failed();
  assert.match(JSON.stringify(await errorsOf(mine)), /ada-private-word/, "the person sees the reason, with the word");
  assert.equal(await errorsOf(mine, agent), undefined);
  assert.match(JSON.stringify(await errorsOf(await failed(agent), agent)), /ada-private-word/, "an agent sees the reasons of its own import");
});
