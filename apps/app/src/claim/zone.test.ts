import test from "node:test";
import assert from "node:assert/strict";
import { keepOwnZone } from "./zone.ts";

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
