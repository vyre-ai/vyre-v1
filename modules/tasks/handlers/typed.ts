// The words a person types on a task, with any pasted key kept in their own Vault and only its name left in the words.
// A handler asks once it knows this person may do what they ask and before it writes anything. When a key was kept it starts again with the clean words, so no check rests on what was read before the wait.
import { valueWithoutKeys } from "../../../host/src/ctx/pasted-vault.ts";
import type { TasksCtx } from "../projections.ts";

/** The input with these free-text fields made clean, or null when they hold no key. Name free text only: never ids or choices. */
export async function withKeysKept<T extends object>(ctx: TasksCtx, input: T, fields: readonly string[]): Promise<T | null> {
  const typed = Object.fromEntries(Object.entries(input).filter(([f, v]) => fields.includes(f) && v !== undefined));
  const kept = await valueWithoutKeys(ctx, typed);
  return JSON.stringify(kept) === JSON.stringify(typed) ? null : { ...input, ...kept };
}
