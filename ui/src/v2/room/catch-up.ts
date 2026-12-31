// "Catch me up": one line under "Since you were here" saying who wrote and what was decided, when more than a screen is new. The server reads it plainly (chat.catch_up); no model is asked.
import type { SurfaceData } from "../surface.ts";
import type { ThreadView } from "./queries.ts";

/** New messages from here on are more than one screen. */
export const MORE_THAN_A_SCREEN = 10;

interface Summary {
  people: { id: string; count: number }[];
  tasks: unknown[];
  decisions: unknown[];
  at: { text: string }[];
}

const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

export function catchUpLine(c: Summary, nameOf: (id: string) => string, myName: string): string {
  const first = c.people[0];
  if (!first) return "";
  const rest = c.people.length - 1;
  const who = `${nameOf(first.id)}${rest ? ` and ${many(rest, "other")}` : ""} wrote.`;
  const work: string[] = [];
  if (c.decisions.length) work.push(many(c.decisions.length, "decision"));
  if (c.tasks.length) work.push(many(c.tasks.length, "task"));
  if (myName && c.at.some((a) => a.text.includes("@" + myName))) work.push("you are mentioned");
  if (!work.length) return who;
  const list = work.length > 1 ? `${work.slice(0, -1).join(", ")} and ${work[work.length - 1]}` : (work[0] as string);
  return `${who} ${list.charAt(0).toUpperCase()}${list.slice(1)}.`;
}

/** The line for an opened chat, "" when there is little new or it cannot be read: the chat never waits for it. */
export async function readCatchUp(data: SurfaceData, view: ThreadView, nameOf: (id: string) => string, myName: string): Promise<string> {
  const from = view.since ? view.messages.findIndex((m) => m.id === view.since) : -1;
  if (from < 0 || view.messages.length - from < MORE_THAN_A_SCREEN) return "";
  try {
    const c = (await data.get("room.catchup", { thread: view.thread.id })) as Summary | null;
    return c?.people ? catchUpLine(c, nameOf, myName) : "";
  } catch {
    return "";
  }
}
