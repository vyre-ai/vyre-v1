// The Tasks page's list as words: what is yours, what you gave to others, in which order, and what is said about each. No page in here, so it is tested alone.
import { dayWord, deviceZone } from "../../../../lib/zones.ts";
import type { Ask } from "../shell/types.ts";
import type { Row } from "./queries.ts";

const WORK: Record<string, string> = { todo: "Not started", doing: "In progress", in_review: "Being checked", awaiting_approval: "Waiting for a yes", done: "Finished", canceled: "Canceled" };
const ASKS: Record<string, string> = { approve: "Needs a yes", review: "Needs a check", answer: "Has a question", unblock: "Is stuck and needs help", signature: "Needs a signature" };

export const closed = (r: Row): boolean => r.state === "done" || r.state === "canceled";
export const stateWord = (r: Row): string => (closed(r) ? WORK[r.state] : (ASKS[r.kind] ?? (r.blocked ? "Waiting for other work" : WORK[r.state]))) ?? "";

/** Only your own open work is ticked off here: a question or a yes is answered where it was asked. */
export const canFinish = (r: Row, me: string): boolean => r.kind === "work" && me !== "" && r.who === me && (r.state === "todo" || r.state === "doing");

/** The two answers a request can be given right here. None when it must be read first, has choices, or is your own work: the tick is for that. */
export function answersOf(a: Ask | undefined): { yes: string; no: string } | null {
  if (!a || a.readIn || a.choices || a.link || a.start || (a.yes && !a.no)) return null;
  return { yes: a.action, no: a.no?.label ?? "Not now" };
}

/** What a press on one of them does. */
export function answerWith(a: Ask, yes: boolean): { act: "tasks.yes" | "tasks.no" | "tasks.accept" | "tasks.back"; input: Record<string, string> } {
  const handedIn = a.kind === "work" && !a.yes;
  const key = (yes ? a.yes : a.no)?.key;
  const input = { ask: a.id, ...(yes ? {} : { note: a.no?.label ?? "Not now" }), ...(key && !handedIn ? { key } : {}) };
  return { act: handedIn ? (yes ? "tasks.accept" : "tasks.back") : yes ? "tasks.yes" : "tasks.no", input };
}

export function dueWord(r: Row, now: number, zone: string = deviceZone()): { text: string; late: boolean } | null {
  if (r.due === undefined || closed(r)) return null;
  const day = dayWord(r.due, now, zone);
  const plain = /^(Today|Tomorrow|Yesterday)$/.test(day) ? day.toLowerCase() : day;
  const late = r.due < now && day !== "Today";
  return { text: late ? `Was due ${plain}` : `Due ${plain}`, late };
}

const order = (a: Row, b: Row): number => {
  if (closed(a) && closed(b)) return b.updatedAt - a.updatedAt;
  if (a.yourTurn !== b.yourTurn) return a.yourTurn ? -1 : 1;
  const [x, y] = [a.due ?? Infinity, b.due ?? Infinity];
  return x === y ? b.createdAt - a.createdAt : x - y;
};

/** A task that is both (given away, and now waiting for you) stands once, with yours. */
export function sorted(mine: readonly Row[], given: readonly Row[]): { mine: Row[]; given: Row[] } {
  const yours = new Set(mine.map((r) => r.id));
  return { mine: [...mine].sort(order), given: given.filter((r) => !yours.has(r.id)).sort(order) };
}

/** Every word somebody types must be in the title or in a name on the task. */
export function found(rows: readonly Row[], q: string, nameOf: (id: string) => string): Row[] {
  const said = q.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    const all = `${r.title} ${nameOf(r.who)} ${nameOf(r.by)}`.toLowerCase();
    return said.every((w) => all.includes(w));
  });
}
