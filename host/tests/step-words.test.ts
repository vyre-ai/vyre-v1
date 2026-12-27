// A step of an automation saves words where people read them: held when somebody there may not open what the run read.
import test from "node:test";
import assert from "node:assert/strict";
import { stepWordsShut } from "../src/gateway/step-words.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const words = (name: string): CapabilityDef => ({ name, input: { type: "object", properties: { fileId: { type: "string" }, name: { type: "string" }, text: { type: "string" } } } }) as unknown as CapabilityDef;
const read = [{ person: "usr_dana", reads: [{ type: "file", id: "fil_shut" }] }];
const seed = (over: object = {}): CtxSeed => ({ space: "spc_1", principal: { kind: "person", id: "usr_dana" }, callerModule: "steps-core", step: { read }, ...over }) as unknown as CtxSeed;
function door(shut: boolean): { deps: InvokeDeps; asked: unknown[] } {
  const asked: unknown[] = [];
  const deps = { typeOf: (id: string) => (id.startsWith("fil_") ? "file" : undefined), stepReadsShut: async (_s: CtxSeed, ask: unknown) => (asked.push(ask), shut) } as unknown as InvokeDeps;
  return { deps, asked };
}
const into = (fileId: string) => ({ fileId, text: "The table says 4471" });
const target = (id: string) => ({ type: "file", id }) as never;

test("held when somebody who can open the place may not open what was read, and let through when all may", async () => {
  for (const shut of [true, false]) {
    const d = door(shut);
    assert.equal(await stepWordsShut(d.deps, words("sheets.append_rows"), into("fil_open"), seed(), target("fil_open")), shut);
    assert.deepEqual(d.asked, [{ person: "usr_dana", reads: read[0]!.reads, land: { places: [{ type: "file", id: "fil_open" }], people: [] } }]);
  }
});
test("writing back into the very thing it read is not asked about", async () => {
  const d = door(true);
  assert.equal(await stepWordsShut(d.deps, words("sheets.append_rows"), into("fil_shut"), seed(), target("fil_shut")), false);
  assert.deepEqual(d.asked, []);
});
test("writing back into the record it read still asks about its fields: not all who open it see every one", async () => {
  const d = door(true);
  const reads = [{ type: "record", id: "rec_1", fields: ["phone"] }];
  const deps = { ...d.deps, typeOf: (id: string) => (id.startsWith("rec_") ? "record" : undefined) } as unknown as InvokeDeps;
  const c = { name: "records.update", input: { type: "object", properties: { recordId: { type: "string" }, name: { type: "string" } } } } as unknown as CapabilityDef;
  const call = stepWordsShut(deps, c, { recordId: "rec_1", name: "It is 4471" }, seed({ step: { read: [{ person: "usr_dana", reads }] } }), { type: "record", id: "rec_1" } as never);
  assert.equal(await call, true);
  assert.deepEqual((d.asked[0] as { reads: unknown }).reads, [{ ...reads[0], fieldsOnly: true }]);
});
test("a step that writes to the thing it read and to a second place is asked about", async () => {
  const d = door(true);
  const both = { fileId: "fil_shut", text: "The table says 4471" };
  const deps = { ...d.deps, landsOn: async () => [both, { fileId: "fil_open" }] } as unknown as InvokeDeps;
  assert.equal(await stepWordsShut(deps, words("sheets.append_rows"), both, seed(), target("fil_shut")), true);
});
test("a file that is only named and handed on is asked about, though the step holds no words", async () => {
  const d = door(true);
  const pdf = { name: "documents.make_pdf", input: { type: "object", properties: { fileId: { type: "string" }, folderId: { type: "string" } } } } as unknown as CapabilityDef;
  assert.equal(await stepWordsShut(d.deps, pdf, { fileId: "fil_shut", folderId: "fld_open" }, seed(), target("fil_shut")), true);
});
test("a step that read nothing, a call deeper down and an action with a check of its own are left alone", async () => {
  const d = door(true);
  assert.equal(await stepWordsShut(d.deps, words("sheets.append_rows"), into("fil_open"), seed({ step: {} }), target("fil_open")), false);
  assert.equal(await stepWordsShut(d.deps, words("sheets.append_rows"), into("fil_open"), seed({ callerModule: "sheets" }), target("fil_open")), false);
  assert.equal(await stepWordsShut(d.deps, words("chat.post"), into("fil_open"), seed(), target("fil_open")), false);
});
test("a check that breaks saves nothing", async () => {
  const deps = { ...door(false).deps, stepReadsShut: async () => { throw new Error("down"); } } as unknown as InvokeDeps;
  await assert.rejects(stepWordsShut(deps, words("sheets.append_rows"), into("fil_open"), seed(), target("fil_open")), /down/);
});
