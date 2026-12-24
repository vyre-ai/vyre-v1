// Data against a real server: a row just added can be opened, and a column a person adds is kept, shown and written to.
import test from "node:test";
import assert from "node:assert/strict";
import { bootReach } from "./support/reach-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { maps } from "../ui/src/v2/data/live.ts";
import { loadRow } from "../ui/src/v2/data/row-load.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const clock = { now: () => 0, later: () => () => undefined } as never;

test("an envelope added in Data opens by the id the server gave it", { timeout: 115_000 }, async () => {
  const r = await bootReach();
  try {
    const data = createLiveProvider({ call: async (cap: string, input: unknown) => r.must("owner", cap, input as Record<string, unknown>) }, maps, clock);
    const made = (await data.act("data.add-row", { id: "envelope", name: "Lease for Unit 4", key: "title" })) as { id?: string };
    assert.ok(made.id, "the answer names the new row");
    assert.equal((await loadRow(data, `envelope~${made.id}`)).title, "Lease for Unit 4");
  } finally {
    await r.stop();
  }
});

test("a column added in Data is there after a reload, past the eighth, and takes a value", { timeout: 115_000 }, async () => {
  const r = await bootReach();
  try {
    const data = createLiveProvider({ call: async (cap: string, input: unknown) => r.must("owner", cap, input as Record<string, unknown>) }, maps, clock);
    const def = async () => (await data.get("data.table.def", { id: "contact" })) as { cols: { k: string; t: string }[] };
    await data.act("data.add-column", { id: "contact", key: "added_shoe_size", name: "Shoe size", agent: "" });
    assert.ok((await def()).cols.some((c) => c.k === "added_shoe_size" && c.t === "Shoe size"), JSON.stringify((await def()).cols));
    const row = (await data.act("data.add-row", { id: "contact", name: "Dana Kim", key: "name" })) as { id: string };
    await data.act("data.edit-cells", { id: "contact", cells: [{ rowId: row.id, key: "added_shoe_size", value: "38" }] });
    const rows = (await data.get("data.table.rows", { id: "contact" })) as { rows: Record<string, unknown>[] };
    assert.equal(rows.rows.find((x) => x["id"] === row.id)?.["added_shoe_size"], "38");
  } finally {
    await r.stop();
  }
});
