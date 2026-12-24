// An automation that keeps failing is told once, by name and in words a person knows; its own page can say when it last failed and why.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootHour, waitFor } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
const key = (): string => globalThis.crypto.randomUUID();
type Obj = Record<string, unknown>;
const call = (who: Person, cap: string, input: Obj): Promise<Obj> => who.call(cap, { ...input, idempotencyKey: key() }) as Promise<Obj>;
const pump = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) {
    await h.d.hooks!.pump();
    await new Promise((s) => setTimeout(s, 100));
  }
};
const idIn = (v: unknown, prefix: string): string => {
  const id = new RegExp(`"(${prefix}_[a-z0-9]+)"`).exec(JSON.stringify(v))?.[1];
  assert.ok(id, `${prefix} in ${JSON.stringify(v).slice(0, 200)}`);
  return id;
};

before(async () => {
  h = await bootHour("automation-trouble", { keepDir: true });
}, { timeout: 300_000 });
after(async () => {
  await h?.stop();
});


test("two failed runs make one notice, which names the automation and says what it works on is gone", { timeout: 200_000 }, async () => {
  const o = h.owner;
  const recordId = idIn(await call(o, "records.create", { type: "contact", fields: { name: "Gone soon" } }), "rec");
  const nodes = [{ id: "n1", key: "records.update", input: { type: "contact", recordId, patch: { name: "x" } } }];
  const automationId = idIn(await call(o, "automations.create", { name: "Tidy the Okapi card", definition: { triggers: [{ key: "manual" }], nodes } }), "aut");
  await call(o, "automations.set_enabled", { automationId, enabled: true });
  await call(o, "records.delete", { recordId, type: "contact" });
  await pump();
  for (let i = 0; i < 2; i++) {
    await call(o, "automations.run", { automationId });
    await pump();
  }
  const notices = async (): Promise<string[]> =>
    ((await o.call("notifications.list", { limit: 100 })) as { notifications: { title: string; kind: string; count?: number }[] }).notifications
      .filter((n) => /failed/.test(n.title))
      .map((n) => `${n.kind} x${n.count ?? 1}: ${n.title}`);
  await waitFor(async () => {
    await h.d.hooks!.pump();
    return (await notices()).length > 0 ? true : null;
  }, 20_000, "a notice");
  await pump();
  const got = await notices();
  assert.deepEqual(got, ["run.failed x1: Tidy the Okapi card failed: something it works on is not there any more"], JSON.stringify(got));
  const row = ((await o.call("automations.list", {})) as { automations: { id: string; lastRun?: { why?: string } }[] }).automations.find((x) => x.id === automationId);
  assert.equal(row?.lastRun?.why, "something it works on is not there any more");
});
