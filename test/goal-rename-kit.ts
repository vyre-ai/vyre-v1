// An agent that opens a goal and then changes its wanted result or its title, on a real server: does it go through, or is it stopped.
import assert from "node:assert/strict";
import { key, turn } from "./carried-words-kit.ts";
import type { Call, World } from "./carried-words-kit.ts";
import { ok } from "./support/model-space.ts";

export type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export const goals = (w: World) => {
  const call = async (cap: string, i: object): Promise<Any> => ok(w.d, w.owner.token, cap as never, { ...key(), ...i } as never);
  const make = async (more: object = {}): Promise<{ id: string; threadId: string }> =>
    (await call("goals.create", { title: "Before", leadAgentId: w.agent, deadline: Date.now() + 90 * 86_400_000, finish: { kind: "owner", line: "done" }, start: false, ...more })).goal;
  const open = (goalId: string): Call => ["goals_get", { goalId }];
  const change = (field: "outcome" | "title") => {
    const now = async (goalId: string): Promise<unknown> => (await call("goals.get", { goalId })).goal[field];
    const set = (goalId: string, to: string): Call => ["goals_update", { goalId, [field]: to }];
    const goes = async (what: string, goalId: string, threadId: string, to: string, ...before: Call[]): Promise<void> => {
      const said = await turn(w, threadId, ...before, set(goalId, to));
      assert.equal(await now(goalId), to, `${what}: ${said.slice(0, 400)}`);
    };
    const stops = async (what: string, goalId: string, threadId: string, ...before: Call[]): Promise<void> => {
      const was = await now(goalId);
      const said = await turn(w, threadId, ...before, set(goalId, "Not this"));
      assert.equal(await now(goalId), was, what);
      assert.match(said, /permission\.never_ask|not_open_to_everyone/, `${what}: ${said.slice(0, 400)}`);
    };
    return { goes, stops };
  };
  /** `goes` and `stops` change the wanted result, which shows only in the goal; those of `title` its title, which shows in lists and tasks too. */
  return { call, make, open, ...change("outcome"), title: change("title") };
};
