// vault.key_expiry.sweep: the owner of a key whose time ends within 24 hours is told once per item per day, with the name and the time and nothing else; the host service only.
// @reads /modules/vault/handlers/expiry.ts
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import { keyExpirySweep } from "../handlers/expiry.ts";
import { SECRET, harness, refusedWith } from "../fixtures/harness.ts";

const DAY = 24 * 3_600_000;
type Json = Record<string, unknown>;

async function rig() {
  const h = harness();
  const owner = h.ctx.principal.id;
  const f = String(
    ((await v.foldersCreate(h.ctx, { name: "Keys", scope: "mine", idempotencyKey: "k-f" })) as { folder: Json }).folder[
      "id"
    ],
  );
  const sent: Json[] = [];
  const scheduled: Array<{ at: number; cap: string }> = [];
  const ctx = h.ctx as unknown as {
    call: (c: string, i: unknown) => Promise<unknown>;
    schedule: (at: number, cap: string) => Promise<void>;
  };
  ctx.call = async (cap, input) =>
    cap === "notifications.send" ? (sent.push(input as Json), { outcome: "badge" }) : {};
  ctx.schedule = async (at, cap) => void scheduled.push({ at, cap });
  const put = async (name: string, days: number | undefined, key: string): Promise<string> =>
    String(
      (
        (await v.itemPut(h.ctx, {
          folderId: f,
          name,
          kind: "api_key",
          fields: [{ key: "api_key", value: SECRET }],
          idempotencyKey: key,
          ...(days === undefined ? {} : { rotateEveryDays: days }),
        } as Parameters<typeof v.itemPut>[1])) as { item: Json }
      ).item["id"],
    );
  return { h, owner, put, sent, scheduled };
}

test("a key that ends within 24 hours tells its owner once a day, with its name and the time, and no value", async () => {
  const { h, owner, put, sent, scheduled } = await rig();
  await put("Ending", 10, "k1"); // created now: ends in 10 days
  await put("Far", 100, "k2");
  await put("No period", undefined, "k3");
  h.actAs("service", "svc_host");
  assert.deepEqual(await keyExpirySweep(h.ctx), { notified: 0 }, "nothing within a day yet");
  h.advance(10 * DAY - 5 * 3_600_000); // five hours before it ends
  assert.deepEqual(await keyExpirySweep(h.ctx), { notified: 1 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!["to"], owner);
  assert.equal(sent[0]!["kind"], "vault.key_expiring");
  assert.equal(sent[0]!["title"], "Ending");
  assert.deepEqual(sent[0]!["data"], { title: "Ending", when: "in 5 hours" });
  assert.equal(JSON.stringify(sent).includes(SECRET), false);
  assert.deepEqual(await keyExpirySweep(h.ctx), { notified: 0 }, "once a day");
  assert.equal(sent.length, 1);
  h.advance(DAY - 5 * 3_600_000 + 3_600_000); // past its end: not told again
  assert.deepEqual(await keyExpirySweep(h.ctx), { notified: 0 });
  assert.ok(scheduled.length >= 1 && scheduled.every((s) => s.cap === "vault.key_expiry.sweep"), "it arms itself");
});

test("a sweep that fails to tell tries again at the next one; only the host may sweep", async () => {
  const { h, put, sent } = await rig();
  await put("Ending", 2, "k1");
  h.advance(2 * DAY - 3_600_000);
  h.actAs("service", "svc_host");
  const ctx = h.ctx as unknown as { call: (c: string, i: unknown) => Promise<unknown> };
  const ok = ctx.call;
  ctx.call = async () => {
    throw new Error("down");
  };
  assert.deepEqual(await keyExpirySweep(h.ctx), { notified: 0 });
  ctx.call = ok;
  assert.deepEqual(await keyExpirySweep(h.ctx), { notified: 1 });
  assert.equal(sent.length, 1);
  for (const who of [
    ["person", "usr_dana"],
    ["agent", "agt_x"],
  ] as const) {
    h.actAs(who[0], who[1]);
    h.ctx.depth = 1;
    assert.equal(await refusedWith(keyExpirySweep(h.ctx)), "permission.no_grant");
  }
});
