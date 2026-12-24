// Start of a goal that is still a draft: which goals a chat is about, whether each waits for Start, and the line that says so. The chat on a computer and on a phone use this one rule.
import type { PauseState } from "./pause.ts";
import type { SurfaceData } from "./surface.ts";

/** What Home says of a goal that waits for its Start. */
export const READY = "Ready to start";
export const DRAFT_LINE = "This is a draft. Nothing runs yet.";

/** The goals that are still a draft, by id: true when this person may start it. A goal that runs is not in here. */
export type Drafts = Record<string, boolean>;

/** The goals a chat is about: the one its window is opened on, and those its messages wrote. */
export function goalsIn(own: string, messages: readonly { k: string; goal?: string }[]): string[] {
  const mine = own && own !== "c" && !own.startsWith("c:") && !own.startsWith("prj_") ? [own] : [];
  return [...new Set([...mine, ...messages.flatMap((m) => (m.k === "m" && m.goal ? [m.goal] : []))])];
}

/** The drafts after one goal was read again. */
export function noteDraft(drafts: Drafts, id: string, p: PauseState | null): Drafts {
  const { [id]: _was, ...rest } = drafts;
  return p?.draft ? { ...rest, [id]: p.may } : rest;
}

/** Reads each goal. One that cannot be read is not offered. */
export async function readDrafts(data: SurfaceData, query: string, ids: string[]): Promise<Drafts> {
  const got = await Promise.all(ids.map((id) => data.get(query, { project: id }).catch(() => null)));
  return ids.reduce<Drafts>((d, id, i) => noteDraft(d, id, got[i] as PauseState | null), {});
}

/** The line above the message box: the goal it speaks of, and whether Start stands in it. The newest message may already offer Start, and then it is not said twice. */
export function draftStrip(own: string, drafts: Drafts, messages: readonly { k: string; goal?: string }[]): { id: string; start: boolean } | null {
  const ids = Object.keys(drafts);
  // several drafts in one chat: each has Start in its own message, and one line cannot speak for all
  const id = own in drafts ? own : ids.length === 1 ? ids[0]! : "";
  if (!id) return null;
  const last = messages.at(-1);
  return { id, start: drafts[id] === true && !(last?.k === "m" && last.goal === id) };
}
