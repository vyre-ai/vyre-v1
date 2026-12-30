// Where an alarm answers, for the Routines page: the chat by name, and whether others read it. The server decides (threads.answers_at, the same check as when the alarm rings); this only words it.
import { useEffect, useState } from "react";
import type { CapMap } from "../../../../../../generated/types.ts";

export type AnswersAt = CapMap["threads.answers_at"]["out"];

export const postedTo = (a: AnswersAt): string => (a.newChat ? "Posted to a new chat" : a.name ? `Posted to “${a.name}”` : "Posted to the chat it was set in");

export const answerLine = (a: AnswersAt): string => `${postedTo(a)}.${a.shared ? " Others in that chat read it." : ""}`;

/** undefined while it is being read, when it could not be read, and for a routine with no such chat: nothing is said that was not found out. */
export function useAnswersAt(call: (cap: string, input: unknown) => Promise<unknown>, threadId: string | undefined, agentId: string): AnswersAt | undefined {
  const [found, setFound] = useState<{ of: string; at: AnswersAt }>();
  useEffect(() => {
    if (threadId === undefined) return;
    let live = true;
    void call("threads.answers_at", { threadId, agentId }).then(
      (at) => live && setFound({ of: threadId, at: at as AnswersAt }),
      () => live && setFound(undefined),
    );
    return () => {
      live = false;
    };
  }, [threadId, agentId]); // eslint-disable-line react-hooks/exhaustive-deps -- call is stable for the pane
  return found !== undefined && found.of === threadId ? found.at : undefined;
}
