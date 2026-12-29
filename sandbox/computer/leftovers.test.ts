// A heavy run that is cut off never reaches its clean-up: the next run removes what it left, and nothing of a run that still goes.
import test from "node:test";
import assert from "node:assert/strict";
import { removeLeftovers, TEST_PID_LABEL } from "./leftovers.ts";

test("removes the containers and volumes of test runs that are gone, and leaves a running one", async () => {
  const ran: string[][] = [];
  const docker = async (args: string[]) => {
    ran.push(args);
    return args[0] === "ps" ? "vyre-comp-hvold 111\nvyre-comp-hvlive 222\n" : "";
  };
  assert.deepEqual(await removeLeftovers(docker, (pid) => pid === 222), ["vyre-comp-hvold"]);
  assert.ok(ran[0]!.includes(`label=${TEST_PID_LABEL}`), "only containers a test marked as its own are looked at");
  assert.deepEqual(ran.slice(1), [
    ["rm", "-f", "vyre-comp-hvold"],
    ["volume", "rm", "-f", "vyre-comp-hvold-profile"],
  ]);
});
