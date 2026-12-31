// What a CLI engine is sent for one turn. A resumed engine session already holds what it said and was told, so it gets only what happened in the thread since its own last reply;
// a fresh one (no session to resume, or a switch from another engine) gets the recent thread. The canonical transcript (agent/src/transcript) decides when to roll a session over.
import { SET_ASIDE_CODE } from "../../../../lib/set-aside.ts";
import { IMPORTED_PREAMBLE } from "../../../../lib/recall-intent.ts";
import { contextPrompt, speaker } from "../../turn-engine/context.ts";
import type { TurnContext } from "../../turn-engine/context.ts";
import { recallText } from "../../turn-engine/recall.ts";
import { quote } from "../../transcript/rollover.ts";
import { inQuotes } from "../../../../lib/in-quotes.ts";
import { cutHidden } from "../../../../lib/visible-text.ts";
import type { StoredMessage, TurnInput } from "../../turn-engine/types.ts";
import { GO_ON } from "../../../../lib/work-rule.ts";

const MAX_MESSAGES = 40;
const MAX_CHARS = 20_000;

const say = (m: StoredMessage, ctx?: TurnContext): string => `${speaker(ctx, m.author.id)}: ${m.body}`;

/**
 * `sent` is what a resumed session already holds of the turn context (section id to hash): the caller keeps one per session, so a stable section is sent once and again only when it changes.
 */
export function defaultPrompt(
  input: TurnInput,
  fresh: boolean,
  steered: readonly StoredMessage[] = [],
  sent?: Map<string, string>,
): string {
  const self = input.agent.id;
  const trigger = input.trigger;
  // what waited together with the trigger is said in full below, wherever it stands in the chat: the agent may have spoken after it was sent, without having read it
  const waiting = input.waiting ?? [];
  const now = new Set([...waiting, ...(trigger ? [trigger] : [])].map((m) => m.id));
  const rows = input.history.filter((m) => !now.has(m.id) && m.body.trim() !== "");
  let last = -1;
  if (!fresh)
    rows.forEach((m, i) => {
      if (m.author.kind === "agent" && m.author.id === self) last = i;
    });
  const since = rows.slice(last + 1).slice(-MAX_MESSAGES);
  // a chat brought in from another tool opens the thread as one message, already cut to size (lib/old-chat.ts): it goes along whole
  const old = since.filter((m) => m.author.kind === "person" && IMPORTED_PREAMBLE.test(m.body));
  const said = since.filter((m) => !old.includes(m)).map((m) => say(m, input.context)).join("\n");
  const context = [...old.map((m) => say(m, input.context)), ...(said === "" ? [] : [said.slice(-MAX_CHARS)])].join("\n");
  const parts: string[] = [];
  const front = contextPrompt(input.context, fresh, sent);
  if (front !== "") parts.push(front);
  if (context !== "") parts.push(`${fresh ? "Earlier in this thread" : "Since your last reply"}:\n${context}`);
  if (input.resumed) {
    const r = input.resumed;
    // a declined call carries the person's reason in the result's message; the agent reads it
    const why =
      !r.approved && typeof (r.result.content as { message?: unknown } | null)?.message === "string"
        ? ` The answer: ${inQuotes((r.result.content as { message: string }).message, 1100)}`
        : "";
    const aside = (r.result.content as { code?: unknown } | null | undefined)?.code === SET_ASIDE_CODE;
    parts.push(`(${r.toolName} was ${r.approved ? "approved" : aside ? "set aside" : "declined"}.${why}${r.approved || aside ? "" : ` ${GO_ON}`})`);
  }
  if (input.handover) {
    // the same turn, going on after the computer it started on went away: what is done stays done
    const h = input.handover;
    const said =
      h.said.trim() === ""
        ? ""
        : ` You had already written:\n${quote(cutHidden(h.said.length > 4000 ? `...${h.said.slice(-4000).toWellFormed()}` : h.said))}\n`;
    const steps =
      h.steps.length === 0
        ? " You had not used any tool yet."
        : ` Steps you had already taken, in order: ${h.steps.slice(-40).join(", ")}.`;
    parts.push(
      `(You started answering the message below on ${h.from}, which went to sleep. You are going on from where you stopped.${said}${steps} Do not repeat a step that is done; continue the answer.)`,
    );
  }
  if (input.notice) parts.push(`(Vyre: ${input.notice})`);
  for (const m of [...waiting, ...steered]) parts.push(say(m, input.context));
  const recalled = input.recall ? recallText(input.recall) : "";
  if (recalled !== "") parts.push(recalled);
  if (trigger && trigger.body.trim() !== "")
    parts.push(
      trigger.author.id === input.asker && trigger.author.kind === "person"
        ? trigger.body
        : say(trigger, input.context),
    );
  return parts.length > 0 ? parts.join("\n\n") : "(continue)";
}
