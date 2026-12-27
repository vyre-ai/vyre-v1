import assert from "node:assert/strict";
import test from "node:test";
import { FILE_CONTENT } from "../../../lib/redact.ts";
import { CONNECTOR_CAPS } from "./agent-read.ts";
import { createRunReads } from "./run-reads.ts";

/** The file ids noted for one call. */
async function noted(cap: string, input: unknown): Promise<string[]> {
  const out: string[] = [];
  const note = createRunReads(async (name, i) => {
    if (name === "mounts.item_for_remote") return { fileId: (i as { remoteId: string }).remoteId === "remote_1" ? "fil_drive" : null };
    assert.equal(name, "runs.note_file");
    assert.equal((i as { runId: string }).runId, "run_1");
    out.push(...(i as { fileIds: string[] }).fileIds);
    return null;
  });
  await note("run_1", cap, input);
  return out;
}

test("every call that opens a file is noted for the Run, and nothing else is", async () => {
  for (const cap of FILE_CONTENT) assert.deepEqual(await noted(cap, { fileId: "fil_1" }), ["fil_1"], cap);
  for (const [cap, key] of CONNECTOR_CAPS) {
    assert.deepEqual(await noted(cap, { [key]: "remote_1" }), ["fil_drive"], cap);
    assert.deepEqual(await noted(cap, { [key]: "remote_2" }), [], `${cap}: a file Vyre does not hold`);
  }
  assert.deepEqual(await noted("files.get", { fileId: "fil_1" }), []);
  assert.deepEqual(await noted("sheets.read_rows", {}), []);
});

test("a file that could not be noted is not read", async () => {
  await assert.rejects(createRunReads(async () => Promise.reject(new Error("locked")))("run_1", "sheets.read_rows", { fileId: "fil_1" }), /locked/);
});
