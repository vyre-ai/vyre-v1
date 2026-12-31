// A call that makes something in a chat, asked twice with one key, makes it once. The door keeps answers by key too, but after the call: a server killed in between forgets, and the caller asks again.
// Here the key is saved in the same step as what the call made (together()), so there is no in between.
import { createHash } from "node:crypto";
import { canonical } from "../../lib/canonical.ts";
import { PICKED } from "../../lib/choices.ts";
import { askerOf, ensure, raise } from "./projections.ts";
import type { ChatCtx } from "./projections.ts";

const KEEP_MS = 30 * 24 * 3600 * 1000;

export interface CallKey<T> {
  /** What this call made the first time, or undefined. Ask before the work, and again inside together(): another call with the key may have finished while this one waited. */
  made(): T | undefined;
  /** Call inside together(), with the ids of what was made. */
  keep(ids: T): void;
}

export function callKey<T extends Record<string, unknown>>(
  ctx: ChatCtx,
  cap: string,
  input: { idempotencyKey?: string | undefined },
): CallKey<T> {
  const key = input.idempotencyKey;
  if (key === undefined) return { made: () => undefined, keep: () => undefined };
  const caller = `${ctx.principal.id}|${askerOf(ctx)}`;
  const hash = createHash("sha256").update(canonical(input)).digest("hex");
  return {
    made() {
      const row = ctx.db.all(
        "SELECT input_hash, made FROM chat_call_key WHERE caller = ? AND cap = ? AND key = ?",
        caller,
        cap,
        key,
      )[0] as { input_hash: string; made: string } | undefined;
      if (row === undefined) return undefined;
      if (row.input_hash !== hash)
        raise(ctx, "validation.precondition_failed", "That key was already used with different input.", {
          reason: "idempotency_conflict",
          cap,
        });
      return JSON.parse(row.made) as T;
    },
    keep(ids) {
      const at = ctx.now();
      ctx.db.run("DELETE FROM chat_call_key WHERE at < ?", at - KEEP_MS);
      ctx.db.run(
        "INSERT INTO chat_call_key (caller, cap, key, input_hash, made, at) VALUES (?, ?, ?, ?, ?, ?)",
        caller,
        cap,
        key,
        hash,
        JSON.stringify(ids),
        at,
      );
    },
  };
}

/** Did this person send that message by pressing a button an agent offered, or by answering a card? The press names itself in the key; the words are an agent's. Told only to the check before a serious step. */
export function pressedBy(ctx: ChatCtx, input: { messageId: string }): { pressed: boolean } {
  ensure(ctx.db);
  const rows = ctx.db.all(
    "SELECT key FROM chat_call_key WHERE caller >= ? AND caller < ? AND cap = 'chat.post' AND json_extract(made, '$.messageId') = ?",
    `${ctx.principal.id}|`,
    `${ctx.principal.id}}`,
    input.messageId,
  ) as { key: string }[];
  return { pressed: rows.some((r) => r.key.startsWith(PICKED) || r.key.startsWith("answer_")) };
}
