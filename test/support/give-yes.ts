// A person's yes to the one step an agent stopped on. The test names the step: when the agent waits on anything else it fails, so a new question is never answered unseen.
import assert from "node:assert/strict";
import { waitFor } from "./live.ts";
import type { RunTool } from "./live.ts";
import type { DriverEvent, ToolResult, TurnInput } from "../../agent/src/turn-engine/types.ts";

type Plan = (input: TurnInput, run: RunTool) => AsyncGenerator<DriverEvent, void>;

/** One call as the person who is asked. It returns what the call answered, and throws when it was refused. */
export type AsPerson = (cap: string, input: unknown) => Promise<unknown>;

/** Says yes when a step waits, and tells whether one did. `atAsk` looks at the world while it still waits: after the yes there is no question left to see. */
export async function yesIfAsked(as: AsPerson, step: string, atAsk?: () => Promise<unknown>): Promise<boolean> {
  const { holds } = (await as("gate.holds.list", { states: ["held"] })) as {
    holds: Array<{ capName: string; taskId: string }>;
  };
  if (holds.length === 0) return false;
  assert.deepEqual([...new Set(holds.map((h) => h.capName))], [step], "the agent waits on this step and no other");
  await atAsk?.();
  for (const h of holds)
    await as("tasks.act", { taskId: h.taskId, action: "approve", idempotencyKey: `yes-${h.taskId}` });
  return true;
}

/** Waits until the agent asks for this step, then says yes. */
export async function giveYes(as: AsPerson, step: string, pump?: () => Promise<unknown>): Promise<void> {
  await waitFor(async () => {
    await pump?.();
    return (await yesIfAsked(as, step)) || null;
  });
}

/**
 * A yes starts a new turn that carries only the answer to the call that waited. A real model reads in the chat what it did before; this gives a scripted plan the same: it runs again from the top,
 * the calls it already made answer from memory without being made again, the one that waited answers with what came back, and the plan goes on from there.
 */
export function goesOn(plan: Plan): Plan {
  const past = new Map<string, { input: TurnInput; answers: ToolResult[] }>();
  return async function* (input, run) {
    const at = `${input.threadId} ${input.agent.id}`;
    const before = input.resumed ? past.get(at) : undefined;
    const kept = [...(before?.answers ?? []), ...(input.resumed && before ? [input.resumed.result] : [])];
    const first = before?.input ?? input;
    const answers: ToolResult[] = [];
    past.set(at, { input: first, answers });
    yield* plan(first, async function* (name, i) {
      const r = kept.shift() ?? (yield* run(name, i));
      answers.push(r);
      return r;
    });
  };
}
