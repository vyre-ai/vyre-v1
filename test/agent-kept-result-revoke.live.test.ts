// A long tool result is kept so the agent can read its cut middle later (agent/src/tools/short-result.ts). Somebody loses access mid-chat: that later read answers nothing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, connect, seededDir } from "./memory-live-kit.ts";
import { join, ok } from "./member-key-kit.ts";
import { keptOwner, keptSlice, shortResult } from "../agent/src/tools/short-result.ts";

test("a kept result is forgotten when a person is removed", { timeout: 180_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  const dana = await join(d, "dana");
  const owner = keptOwner("thr_1", "agt_1", dana.personId);
  const keep = (): string => /fileId "(kept:[A-Za-z0-9]+)"/.exec(shortResult("records_query", "x".repeat(60_000), owner))![1]!;
  const id = keep();
  assert.ok(keptSlice(owner, id, 0, 10));
  await ok(d, d.token, "members.remove", { personId: dana.personId, plan: [] });
  assert.equal(keptSlice(owner, id, 0, 10), null);
});
