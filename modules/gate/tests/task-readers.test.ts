// Who the card says can read a task, and what counts as more readers at Allow (guard, 27 Dec).
import assert from "node:assert/strict";
import test from "node:test";
import { moreReaders, taskReaders } from "../handlers/task-readers.ts";
import type { GateCtx } from "../projections.ts";

type Any = any;

/** Two people share the name Sam. The asker is usr_me. */
function space(members: string[]): GateCtx {
  const names: Record<string, string> = { usr_me: "Me", usr_a: "Sam", usr_b: "Sam" };
  const call = async (cap: string, input: Any) => {
    if (cap === "access.principals.get") return { principal: { name: names[input.principal.id] } };
    return null;
  };
  const readAs = async (who: Any, cap: string) => {
    if (cap === "access.principals.list") return { principals: Object.keys(names).map((id) => ({ id })) };
    if (cap === "threads.get" && [...members, "usr_me"].includes(who.principal.id)) return { thread: { kind: "chat" } };
    // the code the door gives for a plain no
    throw Object.assign(new Error("not theirs"), { error: { code: "permission.not_found" } });
  };
  return { call, readAs, inSeat: () => false } as unknown as GateCtx;
}

const make = (members: string[], source?: Any) => taskReaders(space(members), "tasks.create", { title: "t", ...(source ? { source } : {}) }, source ? undefined : "thr_1", "usr_me");

test("a second person with a name already on the card counts as one more reader", async () => {
  const before = (await make(["usr_a"]))!;
  assert.deepEqual(before.names, ["You", "Sam"]);
  const told = { readers: before.names, openers: before.openers };
  assert.equal(moreReaders(told, await make(["usr_a"])), false);
  assert.equal(moreReaders(told, await make(["usr_a", "usr_b"])), true);
});

test("a chat that cannot be read is said to have other readers, and a task from a run too", async () => {
  const unread = await taskReaders(space([]), "tasks.create", { title: "t" }, "thr_1", undefined);
  assert.ok(unread?.names.includes("others who can open the chat it came from"));
  const run = await taskReaders(space([]), "tasks.create", { title: "t", fields: { project: "prj_1" }, source: { kind: "run", id: "run_1" } }, undefined, "usr_me");
  assert.ok(run?.names.includes("everyone who can open the run it came from"));
});
