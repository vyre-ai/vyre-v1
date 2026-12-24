// On a booted daemon: a task waits for a person who has not been in Vyre since it reached them. They are reminded, then whoever asked is told. Somebody who came back hears nothing more.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, seededDir, waitFor } from "./support/live.ts";
import { as, join } from "./support/people.ts";
import type { Caller } from "./support/people.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const ok = (r: { status: number; data: Json }, what: string): Json => {
  assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.data)}`);
  return r.data;
};
const titles = async (P: Caller): Promise<string[]> =>
  ok(await P("notifications.list", { limit: 50 }), "notifications.list").notifications.map((n: Json) => n.title);
const DAY = 86_400_000;

test("a task nobody has seen: the person is reminded, then whoever asked is told; a person who came back is left alone", async () => {
  const dir = seededDir();
  let at = Date.UTC(2026, 10, 3, 9);
  const d = await boot(dir, null, { now: () => at });
  try {
    await connect(d);
    const O = as(d, d.token!);
    const bea = await join(d, O, "Member", "bea", "Bea Baker");
    const B = as(d, bea.token);
    const beat = async (): Promise<void> => {
      await d.hooks!.pump?.();
      await d.hooks!.runPeriodic("tasks.clock");
      await d.hooks!.pump?.();
      await d.hooks!.pump?.();
    };
    at += 60_000;
    ok(await call(d, "tasks.create", { title: "Send the quote", assigned: { kind: "person", id: bea.id }, idempotencyKey: "unseen-1" }), "create");
    at += DAY + 60_000;
    await beat();
    await waitFor(async () => {
      await d.hooks!.pump?.();
      return (await titles(B)).includes("Still waiting on you: Send the quote") ? true : null;
    });
    assert.equal((await titles(O)).some((t) => /has not seen/.test(t)), false, "not yet");
    at += DAY + 60_000;
    await beat();
    await waitFor(async () => {
      await d.hooks!.pump?.();
      return (await titles(O)).includes("Bea Baker has not seen: Send the quote") ? true : null;
    });
    ok(await B("devices.touch", {}), "Bea opens Vyre");
    ok(await call(d, "tasks.create", { title: "Call the client", assigned: { kind: "person", id: bea.id }, idempotencyKey: "unseen-2" }), "create");
    at += 60_000;
    ok(await B("devices.touch", {}), "Bea is still there");
    at += 3 * DAY;
    await beat();
    await beat();
    assert.equal((await titles(B)).some((t) => t === "Still waiting on you: Call the client"), false, "here after it reached them: never chased");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
