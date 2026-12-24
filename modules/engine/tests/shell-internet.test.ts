import assert from "node:assert/strict";
import test from "node:test";
import { shellReachesInternet, type ShellWalls } from "../shell-internet.ts";
import { wallEgress } from "../sandbox-default.ts";

const turn = { threadId: "thr_1", agentId: "agt_1", asker: "per_1" };
const walls = (o: { mode?: "public" | "providers" | "list"; hosts?: string[]; sandbox?: string; at?: { placement?: string; nodeId?: string } } = {}): ShellWalls => ({
  rule: async () => wallEgress({ mode: o.mode ?? "providers", hosts: o.hosts ?? [] }).rule,
  sandbox: async () => o.sandbox ?? "bwrap",
  placement: async () => o.at ?? { placement: "host" },
});

test("a shell is offline only behind a wall that lets it reach the AI providers alone", async () => {
  assert.equal(await shellReachesInternet(walls(), turn), false);
  assert.equal(await shellReachesInternet(walls({ mode: "list" }), turn), false, "a list with nothing added");
  assert.equal(await shellReachesInternet(walls({ mode: "public" }), turn), true);
  assert.equal(await shellReachesInternet(walls({ mode: "list", hosts: ["fox.test"] }), turn), true);
});

test("a shell with no wall that holds, or on a computer that joined, reaches the internet", async () => {
  assert.equal(await shellReachesInternet(walls({ sandbox: "lowil" }), turn), true);
  assert.equal(await shellReachesInternet(walls({ at: { placement: "device" } }), turn), true);
  assert.equal(await shellReachesInternet(walls({ at: { placement: "host", nodeId: "srv_1" } }), turn), true);
});

test("what cannot be read counts as online", async () => {
  const broken: ShellWalls = { ...walls(), rule: async () => Promise.reject(new Error("no settings")) };
  assert.equal(await shellReachesInternet(broken, turn), true);
});
