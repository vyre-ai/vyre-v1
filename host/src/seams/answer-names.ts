// The lists an agent looks around with, and the one search. A name, a title, a date or a count from such a list is not something the agent has read (lead, 24 Dec): it would make every write after a
// look around wait for a yes. The words beside them are: the last message of a chat, what a task says. So a list gives an agent those words only of what everybody in the company may open; of anything
// else it leaves them out, and the agent opens the thing to read them, which counts. Search shows its words and counts them, but to an agent no person started (an automation, a wake) it shows the words
// only of what everybody may open: with closed words it could not hand in its work, and nobody is there to say yes (lead, 24 Dec).
// Names are still noted, as a kind of their own: an answer in a chat other people read is held to them too (seams/answer-reads.ts).
import { gaveOf, saysWho, thingsOf } from "./answer-found.ts";
import { idsIn } from "./text-source.ts";

export interface Read {
  type: string;
  id: string | null;
  /** Only this goal was opened: `type` and `id` stand in for it, and were not read themselves (answer-kept.ts, onlyOpened). */
  goal?: string;
  /** Everybody who could open that goal just before it was opened (goalOpeners, daemon/lands-on.ts). Not there: not known. */
  openers?: readonly string[];
}
type Line = Record<string, unknown>;
interface Lines {
  /** The fields that say which thing a line is, the first that access knows. The other ids on it are only pointers. */
  is: readonly string[];
  /** What may be shown of any line, at any depth. Every other field counts as words, so a new one is safe before anybody has looked at it. */
  names: ReadonlySet<string>;
}
const lines = (is: string, names: string): Lines => ({ is: is.split(" "), names: new Set(names.split(" ")) });

/** How an agent sits in a chat, without the topics it listens for. */
const SEAT = "agents mode effort when provider model style fromSeq";

export const NAME_LISTS: Readonly<Record<string, Readonly<Record<string, Lines>>>> = {
  "goals.list": {
    goals: lines(
      "projectId threadId",
      "id title status state pace deadline nextCheckinAt updatedAt spentMicros team trend at entered progress tasks tasksDone items itemsDone percent value target start readAt blocked cause code since until missed question assigned",
    ),
  },
  "tasks.list": {
    tasks: lines(
      "id",
      "id key kind title state priority labels due start effort createdAt updatedAt expiresAt snoozedUntil relevantUntil reviewLoops version recur every n source archived at by code",
    ),
  },
  "projects.list": {
    projects: lines("projectId", "title type status health healthSetAt due start archivedAt memberCount openTasks lateTasks"),
  },
  "threads.list": {
    threads: lines("threadId", `title parentTitle path kind reach scopeType lineKind lineAt closedHow closedAt createdAt sharedAt lastMessageAt replyCount unread ${SEAT}`),
  },
  "channels.list": { channels: lines("channelId", `name visibility unread createdAt ${SEAT}`) },
  "agents.list": {
    agents: lines(
      "agentId",
      "name kind role face status team runtime model fallbackModel helperModels accountPolicy captureMode toolsAllowed toolsDenied templateVersion createdAt lastActiveAt limits dayCostMicros minutesPerRun monthCostMicros runCostMicros tokensPerDay turnsPerDay",
    ),
  },
  "files.list": {
    files: lines("fileId", "name kind mime size label version holds createdAt updatedAt deletedAt source provider"),
    folders: lines("folderId", "name path scope label fileCount folderCount updatedAt deletedAt source provider subject kind"),
  },
  "calendar.list_calendars": { calendars: lines("id", "id title color provider state lastSyncAt") },
};
/** One thing opened, whose answer also names what hangs on it. It counts as the project it is in, else as its chat: who may open that may open it. */
const OPENED: Readonly<Record<string, { field: string; is: readonly string[]; points?: readonly string[] }>> = {
  "goals.get": { field: "goal", is: ["projectId", "threadId"] },
  // `points`: these fields only say which chat is the project's own. Nothing of the chat is in the answer, not even its name.
  "projects.get": { field: "project", is: ["projectId"], points: ["channelId", "threadId"] },
};
const HIT = new Set(["kind", "id", "title", "snippet", "recordType", "link", "path", "label", "score", "updatedAt"]);

/** The searches: which field of a hit says where it was found, and what may be shown of a hit without its words. */
const SEARCHES: Readonly<Record<string, { is: readonly string[]; names: ReadonlySet<string> }>> = {
  "search.query": { is: ["id"], names: HIT },
  "chat.search": { is: ["threadId"], names: new Set(["threadId", "messageId", "threadSeq", "thread", "author", "at", "score", "found"]) },
  "chat.transcript.search": { is: ["threadId"], names: new Set(["threadId", "turnId", "idx", "role", "at", "link"]) },
  "chat.history.search": { is: ["threadId"], names: new Set(["source", "ref", "messageId", "threadId", "threadTitle", "threadKind", "seq", "role", "author", "at", "link", "score", "truncated"]) },
};

/** Lists whose lines are words all through, so they count as read whole. In a chat others read, a line somebody there may not open is left out of them too. */
const WHOLE_LISTS: Readonly<Record<string, Readonly<Record<string, { is: readonly string[] }>>>> = {
  "runs.list": { runs: { is: ["id"] } },
  "automations.list": { automations: { is: ["id"] } },
  "events.list": { events: { is: ["subject"] } },
  "events.since": { events: { is: ["subject"] } },
  "calendar.list_events": { events: { is: ["calendarId"] } },
  "meetings.list": { meetings: { is: ["id"] } },
  "memory.quote": { quotes: { is: ["threadId"] } },
};
/** An answer that is nothing but the id of one thing. Closed, it is the answer for a thing that is not there, and the agent is not told that anything is missing. */
const POINTERS: Readonly<Record<string, string>> = { "tasks.by_key": "taskId" };

const NAMES = "^names:";
const UNKNOWN: Read = { type: "*", id: null };
export const asName = (r: Read): Read => ({ type: `${NAMES}${r.type}`, id: r.id });
export const isName = (r: { type: string }): boolean => r.type.startsWith(NAMES);
// Memory an agent is handed is noted as a kind of its own too: it holds back no task, no page and no answer to its person. Only words that are to go to everyone are held to it (restsOn).
const GIVEN = "^given:";
export const asGiven = (r: Read): Read => ({ type: `${GIVEN}${r.type}`, id: r.id });
export const isGiven = (r: { type: string }): boolean => r.type.startsWith(GIVEN);
// Which facts memory put in front of a turn by itself. Kept apart from all of the above: it says nothing until a write is compared with those facts (modules/memory/handed-words.ts).
const HANDED = "^handed:";
export const asHanded = (id: string | null): Read => (id === null ? { type: `${HANDED}*`, id } : { type: `${HANDED}fact`, id });
export const isHanded = (r: { type: string }): boolean => r.type.startsWith(HANDED);
/** How a yes remembers the fact it covered. */
export const handedKey = (id: string | null): string => `${asHanded(id).type}:${id ?? ""}`;
/** How a yes remembers a private fact that was not in the text: it says nothing about a text that does hold the fact. */
export const looseKey = (id: string): string => `${HANDED}loose:${id}`;
/** The thing a noted name or memory belongs to. */
export const nameless = <R extends { type: string }>(r: R): R => {
  const mark = isName(r) ? NAMES : isGiven(r) ? GIVEN : "";
  return mark === "" ? r : { ...r, type: r.type.slice(mark.length) };
};

const isLine = (v: unknown): v is Line => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Uint8Array);
/** Says nothing, or only which thing or who. */
function saysNothing(v: unknown): boolean {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return true;
  if (typeof v === "string") return idsIn(v).has(v);
  if (Array.isArray(v)) return v.every(saysNothing);
  return isLine(v) && (Object.keys(v).length === 0 || saysWho(v));
}
/** The line without its words. `words`: there were some. */
function namesOf(v: unknown, names: ReadonlySet<string>): { bare: unknown; words: boolean } {
  if (Array.isArray(v)) {
    const all = v.map((x) => namesOf(x, names));
    return { bare: all.map((x) => x.bare), words: all.some((x) => x.words) };
  }
  if (!isLine(v)) return { bare: v, words: false };
  const bare: Line = {};
  let words = false;
  for (const [k, x] of Object.entries(v)) {
    if (saysNothing(x)) bare[k] = x;
    else if (names.has(k)) {
      const in_ = namesOf(x, names);
      bare[k] = in_.bare;
      words ||= in_.words;
    } else words = true;
  }
  return { bare, words };
}

const plain = (v: unknown): string => (typeof v === "string" ? v.replace(/[[\]…]/g, "").replace(/\s+/g, " ").trim().toLowerCase() : "");
/** A hit that shows no more than its title. */
const titleOnly = (hit: Line): boolean =>
  Object.keys(hit).every((k) => HIT.has(k)) && (hit["snippet"] === undefined || (typeof hit["snippet"] === "string" && plain(hit["title"]).includes(plain(hit["snippet"]))));

const COUNTS: ReadonlySet<string> = new Set(["total", "count"]);
const PAGES: ReadonlySet<string> = new Set(["next", "nextCursor", "cursor"]);

export interface Less {
  answer: Line;
  /** Something was taken out. The person who asked is told in private; the agent is not, or it could test guesses about what it may not open. */
  cut: boolean;
}
const linesIn = (o: Line): number => Object.values(o).filter(Array.isArray).flat().length;
/** How many there are, for the lines that are left. A list that goes on has no number, cut or not: the number would tell of lines that are not shown. */
export function counted(before: Line, after: Line, asks: boolean): Line {
  const [was, left] = [linesIn(before), linesIn(after)];
  const goesOn = [...PAGES].some((k) => before[k] !== undefined && before[k] !== null);
  // a guess that finds only closed things and one that finds nothing are the same answer: none, and no next page
  const none = asks && left === 0;
  return Object.fromEntries(
    Object.entries(after).flatMap(([k, v]) => {
      if (COUNTS.has(k) && typeof v === "number") return none ? [[k, 0]] : !goesOn && v === was ? [[k, left]] : [];
      return none && PAGES.has(k) ? [] : [[k, v]];
    }),
  );
}

/** After more than one check on the same answer: the first can have dropped the number of a list that goes on, and the next then left nothing. For a call that looks for something that is the answer of a guess that finds nothing. */
export function noneFound(before: unknown, after: unknown): unknown {
  if (!isLine(before) || !isLine(after) || linesIn(before) === 0 || linesIn(after) > 0) return after;
  return Object.fromEntries(
    Object.entries(before).flatMap(([k, v]) => (COUNTS.has(k) && typeof v === "number" ? [[k, 0]] : k in after && !PAGES.has(k) ? [[k, after[k]]] : [])),
  );
}

/** An answer with no row of its own above: each line of it that is a closed thing goes, however deep it stands. `holds`: the kinds that are kept from a chat; a tool of the agent is not one. */
async function anyListWithout(
  answer: Line,
  typeOf: (id: string) => string | undefined,
  closed: (things: Read[]) => Promise<readonly Read[]>,
  holds: (type: string) => boolean,
): Promise<{ kept: Line; cut: boolean } | null> {
  const itself = (v: unknown): string[] => {
    const ids = typeof v === "string" ? [...idsIn(v)].filter((id) => id === v) : isLine(v) && !saysWho(v) ? thingsOf(v, typeOf) : [];
    return ids.filter((id) => holds(typeOf(id) ?? ""));
  };
  // a line that is nothing itself is the thing it holds: what waits for somebody is {task: {id, title}, reason}
  const isIt = (v: unknown): string[] => {
    const own = itself(v);
    return own.length > 0 || !isLine(v) || saysWho(v) ? own : Object.values(v).filter(isLine).flatMap(itself);
  };
  const found = new Set<string>();
  let lists = false;
  const look = (v: unknown): void => {
    if (Array.isArray(v)) {
      lists = true;
      for (const x of v) isIt(x).forEach((id) => found.add(id));
      v.forEach(look);
    } else if (isLine(v)) Object.values(v).forEach(look);
  };
  look(answer);
  if (!lists) return null;
  const shut = new Set(found.size === 0 ? [] : (await closed([...found].map((id) => ({ type: typeOf(id)!, id })))).map((r) => r.id));
  if (shut.size === 0) return { kept: answer, cut: false };
  const less = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.filter((x) => !isIt(x).some((id) => shut.has(id))).map(less);
    return isLine(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, less(x)])) : v;
  };
  return { kept: less(answer) as Line, cut: true };
}

/** An answer for a chat that others read: without the lines `closed` names, so it can be posted there to all of them. In a list that has a row above, a line nobody can place counts as closed; in any other
 *  it stays, and the agent's own answer is held to it as before. `asks`: the call looked for something. Null: no list in it. */
export async function withoutClosed(
  cap: string,
  answer: unknown,
  typeOf: (id: string) => string | undefined,
  closed: (things: Read[]) => Promise<readonly Read[]>,
  holds: (type: string) => boolean = () => true,
  asks = false,
): Promise<Less | null> {
  if (!isLine(answer)) return null;
  const pointer = Object.hasOwn(POINTERS, cap) ? POINTERS[cap]! : undefined;
  if (pointer !== undefined) {
    const id = answer[pointer];
    if (typeof id !== "string") return null;
    const type = typeOf(id);
    return type === undefined || (await closed([{ type, id }])).length > 0 ? { answer: { ...answer, [pointer]: null }, cut: true } : null;
  }
  const search = Object.hasOwn(SEARCHES, cap) ? SEARCHES[cap] : undefined;
  const lists: Readonly<Record<string, Lines | { is: readonly string[] }>> | undefined = search ? { hits: search } : (NAME_LISTS[cap] ?? WHOLE_LISTS[cap]);
  if (!lists) {
    const less = await anyListWithout(answer, typeOf, closed, holds);
    return less && { answer: counted(answer, less.kept, asks), cut: less.cut };
  }
  const thingOf = (line: unknown, is: readonly string[]): Read => {
    for (const f of isLine(line) ? is : []) {
      const at = (line as Line)[f];
      const id = isLine(at) ? at["id"] : at;
      const type = typeof id === "string" ? typeOf(id) : undefined;
      if (type !== undefined) return { type, id: id as string };
    }
    return UNKNOWN;
  };
  const key = (r: Read): string => `${r.type}:${r.id}`;
  const found = Object.entries(lists).flatMap(([k, l]) => (Array.isArray(answer[k]) ? (answer[k] as unknown[]).map((line) => thingOf(line, l.is)) : []));
  const shut = new Set((await closed([...new Map(found.map((r) => [key(r), r])).values()])).map(key));
  const kept: Line = { ...answer };
  for (const [k, l] of Object.entries(lists)) if (Array.isArray(kept[k])) kept[k] = (kept[k] as unknown[]).filter((line) => !shut.has(key(thingOf(line, l.is))));
  return { answer: counted(answer, kept, asks), cut: shut.size > 0 };
}

/** What an agent gets of an answer, and what it has read with it, beside the thing the call was about. `openToAll`: everybody in the company may open this. `alone`: no person started the agent's turn. */
export function givenTo(
  cap: string,
  about: Read,
  answer: unknown,
  typeOf: (id: string) => string | undefined,
  mayAll: (r: Read) => boolean,
  alone = false,
): { answer: unknown; reads: Read[] } {
  const rest = (v: unknown): Read[] => gaveOf(cap, about, v, typeOf);
  if (!isLine(answer)) return { answer, reads: rest(answer) };
  const asked = new Map<string, boolean>();
  const openToAll = (r: Read): boolean => {
    const at = `${r.type}:${r.id}`;
    const said = asked.get(at) ?? mayAll(r);
    asked.set(at, said);
    return said;
  };
  const thing = (line: Line, is: readonly string[]): Read | undefined => {
    for (const f of is) {
      const id = line[f];
      const type = typeof id === "string" ? typeOf(id) : undefined;
      if (type !== undefined) return { type, id: id as string };
    }
    return undefined;
  };

  const opened = OPENED[cap];
  const one = opened && answer[opened.field];
  const its = opened && isLine(one) ? thing(one, opened.is) : undefined;
  if (opened && its) {
    const own = Object.fromEntries(Object.entries(one as Line).filter(([k]) => !opened.points?.includes(k)));
    // an admin's agent gets more of the activity than others who open the goal
    const more = Array.isArray(answer["activity"]) && answer["activity"].some((a) => isLine(a) && a["data"] !== undefined);
    const goal = cap === "goals.get" && !more ? (one as Line)["id"] : undefined;
    return { answer, reads: [typeof goal === "string" ? { ...its, goal } : its, ...rest({ ...answer, [opened.field]: own }).filter((r) => r.id !== its.id).map(asName)] };
  }

  const search = Object.hasOwn(SEARCHES, cap) ? SEARCHES[cap] : undefined;
  if (search && Array.isArray(answer["hits"])) {
    const { hits, ...beside } = answer;
    const reads: Read[] = [];
    const shown = (hits as unknown[]).map((h) => {
      if (!isLine(h)) {
        reads.push(...rest([h]));
        return h;
      }
      const r = thing(h, search.is) ?? UNKNOWN;
      const name = cap === "search.query" && titleOnly(h);
      if (name || !alone || (r.id !== null && openToAll(r))) {
        reads.push(name ? asName(r) : r);
        return h;
      }
      reads.push(asName(r));
      return { ...Object.fromEntries(Object.entries(h).filter(([k]) => search.names.has(k))), snippet: "" };
    });
    return { answer: { ...answer, hits: shown }, reads: [...reads, ...rest(beside)] };
  }

  const lists = NAME_LISTS[cap];
  if (!lists) return { answer, reads: rest(answer) };
  const given: Line = {};
  const beside: Line = {};
  const reads: Read[] = [];
  for (const [k, v] of Object.entries(answer)) {
    const list = Object.hasOwn(lists, k) ? lists[k] : undefined;
    if (!list || !Array.isArray(v)) {
      given[k] = beside[k] = v;
      continue;
    }
    given[k] = v.map((line: unknown) => {
      const r = (isLine(line) && thing(line, list.is)) || UNKNOWN;
      const { bare, words } = isLine(line) ? namesOf(line, list.names) : { bare: undefined, words: true };
      if (words && r.id !== null && openToAll(r)) {
        reads.push(r);
        return line;
      }
      reads.push(asName(r));
      return bare;
    });
  }
  return { answer: given, reads: [...reads, ...rest(beside)] };
}
