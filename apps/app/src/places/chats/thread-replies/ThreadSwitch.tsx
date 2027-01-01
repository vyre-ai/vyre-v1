// "Agents reply in threads": one switch for the chat, in the chat's More menu. On, an agent asked in the chat answers under that message; off, it answers in the chat.
// It reads the chat's own row and writes threads.set_agent_replies; the page changes with the row.
import { useCallback, useEffect, useState } from "react";
import type { CapMap } from "../../../../../../generated/types.ts";
import type { ConversationData } from "../conversation/data.tsx";
import { pickToast, switchToast } from "./model.ts";

type SetIn = CapMap["threads.set_agent_replies"]["in"];
type PickIn = CapMap["threads.set_pick_who"]["in"];
type SwitchData = Pick<ConversationData, "call" | "toast">;
type ChatSwitch = { on: boolean | null; set(on: boolean): void };

/**
 * Whether agents reply in threads in this chat, and a way to change it. `row` is what the chat's own row says (threads.get, live): the page follows it. `null` when the row is not known yet or the chat has no
 * such choice. A press shows the new state at once and goes back if the write fails.
 */
export function useReplySwitch(data: SwitchData, threadId: string, row: boolean | undefined): ChatSwitch {
  const write = useCallback((next: boolean) => data.call("threads.set_agent_replies", { threadId, inThreads: next } satisfies SetIn), [data, threadId]);
  return useChatSwitch(data, threadId, row, write, switchToast);
}

/** "Let Vyre pick who answers" in this chat, off until a person turns it on. */
export function usePickSwitch(data: SwitchData, threadId: string, row: boolean | undefined): ChatSwitch {
  const write = useCallback((next: boolean) => data.call("threads.set_pick_who", { threadId, on: next } satisfies PickIn), [data, threadId]);
  return useChatSwitch(data, threadId, row, write, pickToast);
}

function useChatSwitch(
  data: SwitchData,
  threadId: string,
  row: boolean | undefined,
  write: (on: boolean) => unknown,
  toast: (on: boolean) => string,
): ChatSwitch {
  const [mine, setMine] = useState<boolean | null>(null);
  useEffect(() => {
    setMine(null);
  }, [row, threadId]);
  const on = mine ?? row ?? null;
  const set = useCallback(
    (next: boolean): void => {
      setMine(next);
      const failed = (): void => {
        setMine(null);
        data.toast("Could not change that.");
      };
      try {
        void Promise.resolve(write(next)).then(() => data.toast(toast(next)), failed);
      } catch {
        failed();
      }
    },
    [data, write, toast],
  );
  return { on, set };
}
