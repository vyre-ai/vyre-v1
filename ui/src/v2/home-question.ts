// The strip above Home's box, on a computer and a phone: the question the person's own Assistant is waiting on. While it shows, what they type answers it; put away, or not there, it starts a new talk.
import type { CapMap } from "../../../generated/types.ts";
import { esc } from "./esc.ts";
import type { LiveMap } from "./provider/types.ts";

export type HomeQuestion = NonNullable<CapMap["chat.home_question"]["out"]["question"]>;

export const homeQuestionMap: LiveMap = {
  cap: "chat.home_question",
  input: () => ({}),
  out: (raw) => (raw as CapMap["chat.home_question"]["out"]).question ?? null,
};

export interface HomeAsked {
  set(q: unknown): void;
  /** The person wants to say something new: this question is not answered by what they type next. */
  away(): void;
  /** The question on screen, if one is. What is sent says it answers this one. */
  shown(): HomeQuestion | null;
}

export function homeAsked(): HomeAsked {
  let now: HomeQuestion | null = null;
  let gone = "";
  return {
    set: (q) => void (now = (q as HomeQuestion | null) ?? null),
    away: () => void (gone = now?.messageId ?? ""),
    shown: () => (now && now.messageId !== gone ? now : null),
  };
}

/** `attr` is how the screen hears a press: data-act on a computer, data-a on a phone. */
export const homeQuestionHtml = (q: HomeQuestion | null, attr: "data-act" | "data-a"): string =>
  q ? `<div class="hq" role="status"><span class="hq-t"><b>${esc(q.agentName)} asked:</b> ${esc(q.text)}</span><button type="button" class="hq-new" ${attr}="hq-new">Start something new</button></div>` : "";
