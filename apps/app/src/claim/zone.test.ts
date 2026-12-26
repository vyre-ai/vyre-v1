import test from "node:test";
import assert from "node:assert/strict";
import { keepOwnZone, keepOwnZoneOnce } from "./zone.ts";

const server = (source: string, refuse = false) => {
  const sets: Record<string, unknown>[] = [];
  const call = async (cap: string, input: Record<string, unknown>): Promise<unknown> => {
    if (cap === "settings.get") return { row: { source } };
    if (refuse) throw new Error("no");
    sets.push(input);
    return {};
  };
  return { sets, call };
};

test("setup keeps this computer's time zone for the owner", async () => {
  const s = server("default");
  assert.equal(await keepOwnZone(s.call, "America/Los_Angeles"), true);
  assert.deepEqual(s.sets, [{ key: "profile.timezone", value: "America/Los_Angeles" }]);
});

test("a time zone the person chose is left alone", async () => {
  const s = server("person");
  assert.equal(await keepOwnZone(s.call, "America/Los_Angeles"), false);
  assert.deepEqual(s.sets, []);
});

test("a refusal does not undo the setup", async () => {
  assert.equal(await keepOwnZone(server("default", true).call, "America/Los_Angeles"), false);
});

test("a save that failed is tried again at the next opening, and one that worked is not asked again", async () => {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  const bad = server("default", true);
  await keepOwnZoneOnce(bad.call, store, "spc_1:per_1", "Asia/Bangkok");
  const good = server("default");
  await keepOwnZoneOnce(good.call, store, "spc_1:per_1", "Asia/Bangkok");
  assert.equal(good.sets.length, 1);
  await keepOwnZoneOnce(good.call, store, "spc_1:per_1", "Asia/Bangkok");
  assert.equal(good.sets.length, 1);
});
