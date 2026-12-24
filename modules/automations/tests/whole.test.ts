import assert from "node:assert/strict";
import { test } from "node:test";
import { conditionKeys, whole } from "../handlers/whole.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const ctx: Any = { call: async () => ({}) };
const saved = (version: number, fields: object, prev: object): Any => ({ id: "e1", type: "record.updated", payload: { recordId: "r1", type: "deal", version, fields, prev } });
const holds = (fields: object, version: number) => async () => ({ record: { version, fields } });

test("a field the save did not write is added as the record has it, the same before and after", async () => {
  const got = await whole(ctx, saved(2, { stage: "won" }, { stage: "open" }), ["stage", "owner"], holds({ stage: "won", owner: "Lena" }, 2));
  assert.deepEqual([got.payload["fields"], got.payload["prev"]], [{ stage: "won", owner: "Lena" }, { stage: "open", owner: "Lena" }]);
});

// version 2 was saved at 200, later saves made the owner Sam and then Kim
const past: Any = {
  call: async (cap: string, input: Any) =>
    cap === "records.versions" ? { versions: [{ n: 4, at: 400 }, { n: 2, at: 200 }] } : input.at === 200 ? { record: { version: 2, fields: { stage: "won", owner: "Lena" } } } : null,
};

test("after later saves it is the value at this save, not the value now", async () => {
  const got = await whole(past, saved(2, { stage: "won" }, { stage: "open" }), ["owner"], holds({ stage: "won", owner: "Kim" }, 4));
  assert.equal((got.payload["fields"] as Any).owner, "Lena");
});

test("when that save can not be looked up again, a later value is never used", async () => {
  const ev = saved(3, { stage: "won" }, { stage: "open" });
  assert.equal(await whole(past, ev, ["owner"], holds({ stage: "won", owner: "Kim" }, 4)), ev);
});

test("a record that can not be read leaves the event as it is", async () => {
  const ev = saved(2, { stage: "won" }, { stage: "open" });
  assert.equal(await whole(ctx, ev, ["owner"], async () => null), ev);
});

test("only record conditions name fields to fill in", () => {
  assert.deepEqual(conditionKeys([{ key: "record_change", filter: { where: { a: 1, b: 2 } } }, { key: "form_submitted", filter: { where: { c: 1 } } }] as Any), ["a", "b"]);
});
