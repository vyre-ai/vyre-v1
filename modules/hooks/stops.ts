// The stop lines and what people answered on them. An answer belongs to one line, once, and lets go by only the act that line was about.
import type { HookFire } from "../../lib/hooks.ts";
import { choiceOf } from "../../lib/hooks.ts";
import type { Act } from "./act.ts";
import { ensure } from "./projections.ts";
import type { AllowRec, HooksCtx } from "./projections.ts";

type Row = Record<string, unknown>;
export const PASS_MS = 10 * 60_000;
const KEEP_STOPS = 2000;

export interface Stop {
  id: number;
  act: string;
  targets: string[];
  words: string;
  readable: boolean;
  answered: boolean;
}
export function keepStop(ctx: HooksCtx, messageId: string, hookId: string, f: HookFire, a: Act): void {
  ensure(ctx.db);
  ctx.db.run(
    "INSERT INTO hooks_stop (message_id, hook_id, event, thread_id, agent_id, act, targets, words, readable, print, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    messageId,
    hookId,
    f.event,
    f.threadId,
    f.agentId,
    a.key,
    JSON.stringify(a.targets),
    a.words,
    a.readable ? 1 : 0,
    a.print,
    ctx.now(),
  );
  ctx.db.run("DELETE FROM hooks_stop WHERE id <= (SELECT MAX(id) FROM hooks_stop) - ?", KEEP_STOPS);
}
/** The stop a line stands for, only when it is this hook's and in this chat. */
export function stopOf(ctx: HooksCtx, messageId: string, hookId: string, threadId: string): Stop | null {
  ensure(ctx.db);
  const r = ctx.db.all(
    "SELECT * FROM hooks_stop WHERE message_id = ? AND hook_id = ? AND thread_id = ?",
    messageId,
    hookId,
    threadId,
  )[0] as Row | undefined;
  return r
    ? {
        id: r["id"] as number,
        act: r["act"] as string,
        targets: JSON.parse(String(r["targets"])) as string[],
        words: r["words"] as string,
        readable: r["readable"] === 1,
        answered: r["answer"] !== null,
      }
    : null;
}
/** Takes the one answer a line has: false when somebody was first. "allowed" opens a pass for ten minutes. */
export function answerStop(ctx: HooksCtx, id: number, answer: "allowed" | "always" | "denied", by: string): boolean {
  return (
    ctx.db.run(
      "UPDATE hooks_stop SET answer = ?, by = ?, expires_at = ? WHERE id = ? AND answer IS NULL",
      answer,
      by,
      answer === "allowed" ? ctx.now() + PASS_MS : null,
      id,
    ).changes === 1
  );
}
/** Uses up a live pass: the same hook, chat, agent and act. */
export function takePass(ctx: HooksCtx, hookId: string, f: HookFire, a: Act): boolean {
  ensure(ctx.db);
  return (
    ctx.db.run(
      "UPDATE hooks_stop SET used_at = ? WHERE id = (SELECT id FROM hooks_stop WHERE hook_id = ? AND thread_id = ? AND agent_id = ? AND print = ? AND answer = 'allowed' AND used_at IS NULL AND expires_at > ? ORDER BY id LIMIT 1)",
      ctx.now(),
      hookId,
      f.threadId,
      f.agentId,
      a.print,
      ctx.now(),
    ).changes === 1
  );
}
/** A rule somebody still has to look at: "check" works and may be wrong, "off" was too wide and lets nothing by. */
export function reviewOf(r: AllowRec): "check" | "off" | null {
  if (r.seen) return null;
  const kind = choiceOf(r.tool)?.key ?? "";
  return r.target !== "" && ["email", "text", "link", "file"].includes(kind) ? "check" : "off";
}
/** Is this act let go by for good? Only an act read in full, and only when everything it reaches has a rule. */
export function isAllowed(rules: AllowRec[], tool: string | undefined, a: Act): boolean {
  if (!a.readable) return false;
  const live = rules.filter((r) => (r.tool === a.key || r.tool === tool) && r.target !== "" && reviewOf(r) !== "off");
  return a.targets.every((t) => live.some((r) => r.target === t));
}
