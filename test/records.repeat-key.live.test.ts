// Two people save with the same repeat key: each gets their own record. One person's repeat, also two at once and after a restart, stays one record.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir } from "./memory-live-kit.ts";
import { standIn } from "./member-key-kit.ts";
import { as, join } from "./support/people.ts";

test("a repeat key belongs to who sent it, also for records", { timeout: 300_000 }, async () => {
  const dir = seededDir();
  let d = await boot(dir, standIn);
  try {
    const maya = await join(d, as(d, d.token), "Member", "maya", "Maya");
    const tess = await join(d, as(d, d.token), "Member", "tess", "Tess");
    const save = async (token: string, name: string, idempotencyKey: string) => {
      const r = await as(d, token)("records.create", { type: "contact", fields: { name }, idempotencyKey });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data.record as { id: string; fields: { name: string } };
    };
    const first = await save(maya.token, "Harbour", "import-1");
    const other = await save(tess.token, "Lighthouse", "import-1");
    assert.equal(other.fields.name, "Lighthouse", "Tess is answered with what Tess saved");
    assert.notEqual(other.id, first.id);
    assert.equal((await save(maya.token, "Harbour", "import-1")).id, first.id, "Maya's repeat is one record");
    const [a, b] = await Promise.all([save(maya.token, "Pier", "import-2"), save(maya.token, "Pier", "import-2")]);
    assert.equal(a.id, b.id, "two at once are one record");
    await d.stop();
    d = await boot(dir, standIn);
    assert.equal((await save(maya.token, "Harbour", "import-1")).id, first.id, "one record after a restart too");
    assert.equal((await save(tess.token, "Lighthouse", "import-1")).id, other.id);
  } finally {
    await d.stop();
  }
});
