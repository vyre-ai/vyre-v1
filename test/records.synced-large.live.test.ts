// Larkin, rc.42 (26 Nov 2026): lk_event had 4,267 records synced, and records.query as the owner showed 986. A type a sync filled with thousands of records is whole for the owner, in the total and in every page.
import test from "node:test";
import assert from "node:assert/strict";
import { call, hostLog, waitFor } from "./support/eco-live.ts";
import { pump, spec, world } from "./support/sync-live.ts";

const BULK = 4265; // and the app's own two people: 4,267 as at Larkin

test("a synced type of 4,267 records is whole for the owner: every page walked", { timeout: 600_000 }, async () => {
  const w = await world(true, { bulk: BULK });
  try {
    const s = spec("people", 500);
    const applied = await call(w.d, "sync_specs.apply", { spec: s, idempotencyKey: "apply-large" });
    assert.equal(applied.status, 200, JSON.stringify(applied.data));
    await waitFor(
      async () => {
        await pump(w.d);
        const st = (await call(w.d, "sync_types.status", { type: "person" })).data;
        return st.records >= BULK + 2 && !st.catchingUp ? st : null;
      },
      400_000,
      () => hostLog(w.d).slice(-600),
    );
    const ids = new Set<string>();
    let pages = 0;
    for (let cursor: string | undefined; ; pages++) {
      const page = (await call(w.d, "records.query", { type: "person", limit: 500, ...(cursor ? { cursor } : {}) }))
        .data as { rows: Array<{ id: string }>; next?: string };
      for (const r of page.rows) ids.add(r.id);
      cursor = page.next;
      if (!cursor || !page.rows.length) break;
    }
    const lists = (await call(w.d, "access.lists", { type: "record", limit: 5 })).data as { total: number };
    assert.ok(lists.total >= BULK + 2, `access.lists counts ${lists.total}`);
    assert.equal(ids.size, BULK + 2, `every record is in a page (${ids.size} distinct in ${pages + 1} pages)`);
  } finally {
    await w.close();
  }
});
