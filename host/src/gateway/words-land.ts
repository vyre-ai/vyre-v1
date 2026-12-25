// Where the words of a call land: everything it names that somebody could open, and everybody it names. Who may open one of these reads the words, a guest too (lib/closed-words.ts readersAt).
import type { WordsLand } from "../../../lib/closed-words.ts";

const ID = /^[A-Za-z0-9_:.-]{1,80}$/;
const ID_NAME = /(^id|Id|Ids)$/;
/** Fields that name who gets it. An address there may be a guest's, or anybody's outside; in a record's own fields it is only something written down. */
const RECEIVER = /^(to|cc|bcc|attendees?|invitees?|recipients?|receivers?|guests?)$/i;
/** A step of an automation: its id is only its name in there. */
const isStep = (v: object): boolean => "key" in v && typeof v.key === "string";
const SEAT = /^(usr|grp|rol)_/;

/** `meant`: the people a name or a handle can stand for. `target`: what the door decided the call on, with the place a new thing goes into. Null: it names something nobody here knows, or sends to a mail address or to a place worked out later, so where the words land is not known. */
export function wordsLand(input: unknown, target: { type: string; id: string | null; parent?: string | null | undefined } | null, typeOf: (id: string) => string | undefined, meant: (words: string) => readonly string[] = () => []): WordsLand | null {
  const places = new Map<string, { type: string; id: string }>();
  const people = new Set<string>();
  let unknown = false;
  let outside = false;
  const take = (v: string, name: string, to: boolean): void => {
    if ((to && v.includes("@")) || ((to || ID_NAME.test(name)) && v.includes("{{"))) outside = true;
    if (to) for (const p of meant(v)) people.add(p);
    if (!ID.test(v)) return;
    if (SEAT.test(v)) return void people.add(v);
    const type = typeOf(v);
    if (type !== undefined) places.set(v, { type, id: v });
    else if (ID_NAME.test(name)) unknown = true;
  };
  const walk = (v: unknown, name: string, deep: number, to = false): void => {
    if (deep > 30) unknown = true;
    else if (typeof v === "string") take(v, name, to || RECEIVER.test(name));
    else if (Array.isArray(v)) for (const x of v) walk(x, name, deep + 1, to);
    else if (typeof v === "object" && v !== null) for (const [k, x] of Object.entries(v)) if (k !== "idempotencyKey") walk(x, k === "id" && isStep(v) ? "" : k, deep + 1, to || RECEIVER.test(name));
  };
  walk(input, "", 0);
  if (target?.parent) take(target.parent, "parentId", false);
  const known = target !== null && target.id !== null && target.type !== "space";
  if (known) places.set(target.id!, { type: target.type, id: target.id! });
  if (outside || (unknown && !known)) return null;
  const land = { places: [...places.values()], people: [...people] };
  // something named that nobody knows, or the save is about the company itself: the places listed are not all of it
  return unknown || target?.type === "space" ? { ...land, partial: true } : land;
}

/** What a goal hangs on: the ids of its task, project, chat and folder, and the people who own it or help. */
export type GoalHeld = readonly string[];

/** The words of a goal are read by its people and by whoever may open what it hangs on (canSee, modules/goals/projections.ts). A draft has no task yet, so it is looked up here and not among the things of the company. Null: the goal, or something it hangs on, is not known. */
export function goalLand(input: unknown, goalId: string, held: GoalHeld | undefined, typeOf: (id: string) => string | undefined, meant?: (words: string) => readonly string[]): WordsLand | null {
  if (held === undefined || held.some((id) => !SEAT.test(id) && typeOf(id) === undefined)) return null;
  const land = wordsLand([input, held], { type: "goal", id: goalId }, typeOf, meant);
  return land && { ...land, places: land.places.filter((x) => x.id !== goalId), partial: true };
}

/** A page made from a folder, or from one above it, shows what is written there: whoever opens the page reads it. On a page open to the internet, or when the pages can not be read, where the words land is not known. */
export function withPages(land: WordsLand | null, pagesOn: (id: string) => readonly { id: string; access: string }[]): WordsLand | null {
  if (land === null) return null;
  try {
    const pages = land.places.filter((x) => x.type === "folder" || x.type === "file").flatMap((x) => pagesOn(x.id));
    if (pages.some((x) => x.access === "public" || x.access === "password")) return null;
    return { ...land, places: [...land.places, ...pages.map((x) => ({ type: "site", id: x.id }))] };
  } catch {
    return null; // standard-ok: not known counts as every guest
  }
}
