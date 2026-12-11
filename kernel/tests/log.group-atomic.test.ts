// The events of one call are one unit (issue #956): written together in one group commit or not at all. A commit that appended them one by one let a refusal of one event leave the others of the call
// (a resource.created without its record.created: a record nobody announced and everybody could see). maxBatch 2 makes the old split certain: a group of five would have gone over three transactions.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LogClient } from "../src/log/index.ts";
import type { NewEvent } from "../src/log/index.ts";

const ev = (type: string, i: number, vis = "space"): NewEvent =>
  ({
    type,
    sv: 1,
    trace_id: "0123456789abcdef0123456789abcdef",
    actor: "usr_dana",
    vis,
    entity: "rec",
    entity_id: `r${i}`,
    fields: ["name"],
    payload: { i },
  }) as NewEvent;
const open = async (maxBatch: number) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-group-"));
  return { dir, log: await LogClient.open({ path: path.join(dir, "events.db"), space: "sp_1", maxBatch }) };
};

test("a call whose third event is refused leaves none of its five events, and its neighbours are written", async () => {
  const { dir, log } = await open(2);
  try {
    const single = log.append(ev("a.single", 0)); // a neighbour in the same window
    const bad = log.appendAll([
      ev("a.one", 1),
      ev("a.two", 2),
      ev("a.three", 3, "nobody"),
      ev("a.four", 4),
      ev("a.five", 5),
    ]);
    const after = log.append(ev("a.after", 6));
    await assert.rejects(bad, /vis|bad_event/);
    await single;
    await after;
    assert.deepEqual(
      (await log.read({})).map((e) => e.type),
      ["a.single", "a.after"],
    );
    const v = await log.verify();
    assert.equal(v.ok, true, "the chain is whole after the refused call");
    const ok = await log.appendAll([ev("b.one", 7), ev("b.two", 8), ev("b.three", 9)]);
    assert.deepEqual(
      ok.map((e) => e.seq),
      [3, 4, 5],
      "the next call goes on from the head with no gap",
    );
    assert.equal((await log.verify()).ok, true);
  } finally {
    await log.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the events of a call larger than a group commit stay in one transaction", async () => {
  const { dir, log } = await open(3);
  try {
    const stored = await log.appendAll(Array.from({ length: 8 }, (_, i) => ev("c.n", i)));
    assert.deepEqual(
      stored.map((e) => e.seq),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
    assert.equal((await log.verify()).ok, true);
  } finally {
    await log.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
