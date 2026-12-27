// The things whose words a search or a list handed to an agent. Opening one thing notes that thing (seams/answer-reads.ts); a search is bound to the whole Space, so what it gave is only known from the
// answer itself. Every item in it that access knows is a read of its own. Words that belong to no such item are `loose`: whose they are is not known, so they count as closed unless the action is
// sorted by hand as one that shows everybody the same (lib/same-for-all.ts).
import { LEFT_OF, LINE_IS, SAME_FOR_ALL, SAME_LINES } from "../../../lib/same-for-all.ts";
import { idsIn } from "./text-source.ts";

export interface Found {
  /** id to type, as access keeps it */
  things: Map<string, string>;
  loose: boolean;
}
/** Who, not what: a name beside an item. The Space itself is no item either. */
const WHO = /^(usr|act|svc|spc|grp|rol)_/;
const AGENT = /^agt_/;
/** The answer about the answer: how much there is, how long it took, where the next page starts. */
const ABOUT = new Set(["total", "count", "limit", "offset", "cursor", "nextCursor", "next", "tookMs", "asOf", "rev", "now", "sealedChats"]);
/** All that may stand on a line that only says who: {kind, id, name}. */
const NAMES_WHO = new Set(["kind", "type", "id", "name", "avatar", "avatarUrl", "color", "icon"]);

export const saysWho = (o: Record<string, unknown>): boolean =>
  typeof o["id"] === "string" &&
  (AGENT.test(o["id"]) || WHO.test(o["id"])) &&
  ("kind" in o || "type" in o) &&
  Object.keys(o).every((k) => NAMES_WHO.has(k));

const isId = (v: string): boolean => idsIn(v).has(v);
const isWords = (v: unknown): boolean =>
  typeof v === "string" ? v !== "" && !isId(v) : typeof v === "number" || typeof v === "bigint";

/** Which things this line is, or, when it is none itself and says something, the things it points at. */
export function thingsOf(o: Record<string, unknown>, typeOf: (id: string) => string | undefined, lineIs?: { field: string; type: string }): string[] {
  const known = (v: unknown): v is string => typeof v === "string" && !WHO.test(v) && typeOf(v) !== undefined;
  let own = known(o["id"]) ? [o["id"]] : [];
  // a record type has a key for an id (schema.describe)
  if (own.length === 0 && typeof o["key"] === "string" && "plural" in o && typeOf(o["key"]) === "record_type") own = [o["key"]];
  const named = lineIs && o[lineIs.field];
  if (own.length === 0 && typeof named === "string" && typeOf(named) === lineIs?.type) own = [named];
  if (own.length === 0 && Object.entries(o).some(([k, x]) => !ABOUT.has(k) && isWords(x))) {
    const ids = Object.entries(o).flatMap(([k, x]) => (/Id$/.test(k) && known(x) ? [x] : []));
    const things = ids.filter((i) => !AGENT.test(i));
    own = things.length > 0 ? things : ids;
  }
  return own;
}

/**
 * `typeOf`: the type of a thing access knows. `covered`: the type of the one thing the call was about: it is already noted, so what stands beside the items is that thing's.
 * `same`: this line is the same for everybody (lib/same-for-all.ts).
 * `lineIs`: in this list a line names its thing in that field (lib/same-for-all.ts).
 * What the steps of an automation hold is the automation's own (its reads go along by themselves, modules/automations/shut.ts): a chat named there is where a post will go, not a chat that was read.
 * An object with its own id is that thing, and the ids of others on it are only pointers (a task names its chat). One without is what it points at (a line found in a chat names the chat).
 */
export function foundIn(
  answer: unknown,
  typeOf: (id: string) => string | undefined,
  covered: string | undefined,
  same: (line: Record<string, unknown>) => boolean = () => false,
  lineIs?: { field: string; type: string },
): Found {
  const found: Found = { things: new Map(), loose: false };
  const known = (v: unknown): v is string => typeof v === "string" && !WHO.test(v) && typeOf(v) !== undefined;
  const add = (id: string): void => void found.things.set(id, typeOf(id)!);
  const todo: Array<[unknown, string | undefined]> = [[answer, covered]];
  while (todo.length) {
    const [v, inside] = todo.pop()!;
    if (v === null || v === undefined) continue;
    if (typeof v !== "object") {
      if (!inside && isWords(v)) found.loose = true;
      continue;
    }
    if (v instanceof Uint8Array) {
      if (!inside && v.length > 0) found.loose = true;
      continue;
    }
    if (Array.isArray(v)) {
      for (const x of v) todo.push([x, inside]);
      continue;
    }
    const o = v as Record<string, unknown>;
    if (saysWho(o) || same(o)) continue;
    const own = thingsOf(o, typeOf, lineIs);
    own.forEach(add);
    const here = own.length > 0 ? typeOf(own[0]!) : inside;
    for (const [k, x] of Object.entries(o)) {
      if (k === "definition" && here === "automation") continue;
      if (known(k)) {
        add(k);
        todo.push([x, typeOf(k)]);
      } else if (typeof x === "object" || !ABOUT.has(k)) todo.push([x, here]);
    }
  }
  return found;
}

/** The words of a skill in an agent's own library are not the agent's profile, which it may always tell (besidesItself): they are as open as the agent is (lib/answer-closed.ts). */
const asRead = (cap: string, type: string): string => (cap === "skills.load" && type === "agent" ? "agent_skill" : type);

/** What this answer gave the agent, beside the thing the call was about: each a read of its own. `*` when it gave words that cannot be traced to a thing. */
export function gaveOf(
  cap: string,
  target: { type: string; id: string | null },
  answer: unknown,
  typeOf: (id: string) => string | undefined,
): Array<{ type: string; id: string | null }> {
  const covered = target.id !== null && target.type !== "space" && target.type !== "record_type" ? target.type : undefined;
  const { things, loose } = foundIn(LEFT_OF[cap]?.(answer) ?? answer, typeOf, covered, SAME_LINES[cap], LINE_IS[cap]);
  const out: Array<{ type: string; id: string | null }> = [...things].filter(([id]) => id !== target.id).map(([id, type]) => ({ type: asRead(cap, type), id }));
  if (loose && !SAME_FOR_ALL.has(cap)) out.push({ type: "*", id: null });
  return out;
}
