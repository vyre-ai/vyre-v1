// What an agent has read in each chat (seams/answer-reads.ts): in modules.db on a running server, so a restart keeps it; in memory where there is no database (unit tests).
import type { RawDb } from "../ctx/db.ts";
import { asGiven, asHanded, asName, isGiven, isHanded, isName, nameless } from "./answer-names.ts";

export interface KeptRead {
  type: string;
  id: string | null;
  cleared: boolean;
  /** the people it was read for */
  askers: string[];
  /** Which of them could open it themselves when it was read (1): such a thing is asked about again before each answer, for it can be closed to them later. 2: it was thrown away while they still could. */
  opened: Record<string, Opened>;
  /** Of a record: the fields each of them did not see when it was read. Somebody who is not in it: not known. */
  unseen?: Unseen;
}
export type Unseen = Readonly<Record<string, readonly string[]>>;
export type Opened = 0 | 1 | 2;
type Thing = { type: string; id: string | null };
/** May this person open it now, by themselves? */
export type Opens = (person: string, r: Thing) => boolean;
/** Who may open this goal now (goalOpeners, daemon/lands-on.ts). Null: not known. */
export type GoalPeople = (goalId: string) => readonly string[] | null;
/** What the server knows of the fields of a record. */
export interface Fields {
  /** The fields this person does not see now. Null: it can not be told. */
  unseenBy(person: string, id: string): readonly string[] | null;
  /** Do they see all of it that the agent may know? */
  seesAll(person: string, r: Thing & { askers?: readonly string[]; unseen?: Unseen }): boolean;
}
/** past this a chat read too much to list: one marker makes every check treat it as unknown, which never shares */
const MAX_PER_CHAT = 1_000;
const MAX_MEMORY_CHATS = 2_000;

type Note = { thread: string; agent: string; asker: string; resource: { type: string; id: string | null } };
type Row = { type: string; id: string; asker: string; cleared: number; opened?: Opened; unseen?: string | null };

let db: RawDb | null = null;
let opens: Opens | null = null;
let fields: Fields | null = null;
let goalPeople: GoalPeople | null = null;
const memory = new Map<string, Map<string, Row>>();

/** The server hands over modules.db at boot (and takes it back when it stops). */
export function keepReadsIn(to: RawDb | null, who: Opens | null = null, what: Fields | null = null, goal: GoalPeople | null = null): void {
  db = to;
  opens = who;
  fields = what;
  goalPeople = goal;
  memory.clear();
}

// Access has no yes of its own for these: a skill is never open by it, and an agent's browser and library go by who may ask that agent (lib/answer-closed.ts).
const NOT_ASKED: ReadonlySet<string> = new Set(["*", "skill", "browser_profile", "agent_skill"]);
/** Can this person open it now? While that can not be known: null. */
function opensNow(person: string, r: Thing): boolean | null {
  try {
    return opens === null ? null : opens(person, nameless(r));
  } catch {
    return null;
  }
}
/** To be asked about again later? Not known counts as yes. */
const marked = (asker: string, r: Thing): Opened => (opens !== null && asker !== "" && !isHanded(r) && !NOT_ASKED.has(nameless(r).type) && opensNow(asker, r) !== false ? 1 : 0);

/** The fields of a record this person does not see at this moment, to be kept with the read: a field hidden from them later is one the agent still knows. Not known now: none, so all of it counts as read. */
function unseenNow(person: string, r: Thing): readonly string[] | null {
  const own = nameless(r);
  if (fields === null || person === "" || own.type !== "record" || own.id === null) return null;
  try {
    return fields.unseenBy(person, own.id) ?? [];
  } catch {
    return []; // access is being read again: not known
  }
}
function seesAllNow(person: string, r: Thing & { askers?: readonly string[]; unseen?: Unseen }): boolean {
  const own = nameless(r);
  if (fields === null || own.type !== "record") return true;
  try {
    return fields.seesAll(person, { ...r, ...own });
  } catch {
    return false;
  }
}

/** Is one of these closed to this person now, or a field of it that the agent knows? Not known counts as closed. */
export const shutNow = (person: string, reads: readonly (Thing & { others?: boolean; opened?: boolean; askers?: readonly string[]; unseen?: Unseen })[]): boolean =>
  reads.some((r) => (r.others === true || r.opened === true) && (nameless(r).type === "skill" || opensNow(person, r) !== true || !seesAllNow(person, r)));

const rowsOf = (thread: string, agent: string): Row[] =>
  db
    ? (db.all(
        "SELECT resource_type AS type, resource_id AS id, asker, cleared, opened, unseen FROM host_agent_read WHERE thread = ? AND agent = ?",
        thread,
        agent,
      ) as Row[])
    : [...(memory.get(`${thread} ${agent}`)?.values() ?? [])];

/** Two notes of one read: still to be asked about when either says so. */
const both = (a: Opened, b: Opened): Opened => (a === 1 || b === 1 ? 1 : a === 2 || b === 2 ? 2 : 0);

/** Two notes of one read: only a field unseen both times was never read. Known only once: the other time may have shown any of them, so none. */
export const unseenBoth = (a: readonly string[] | undefined, b: readonly string[] | undefined): readonly string[] | undefined => (a && b ? a.filter((f) => b.includes(f)) : a || b ? [] : undefined);
const list = (kept: string | null | undefined): string[] | undefined => (kept ? (JSON.parse(kept) as string[]) : undefined);
/** The same for lists as a table keeps them. `had`: what it kept already; undefined: this was not read before. */
const neverSeen = (now: string | null | undefined, had: string | null | undefined): string | null => {
  const left = had === undefined ? list(now) : unseenBoth(list(now), list(had));
  return left ? JSON.stringify(left) : null;
};
/** What a table keeps of the fields this person did not see, beside words made from a read. A field that was read by its name is no longer one of them. */
export function unseenKept(r: { fields?: readonly string[]; unseen?: Unseen }, person: string, had: string | null | undefined): string | null {
  const [now, named] = [r.unseen?.[person], r.fields];
  if (named?.includes("*")) return "[]";
  // only these fields were read: beside what was kept, that says nothing of the others
  const left = neverSeen(now ? JSON.stringify(now) : named && had, had);
  return left === null || !named ? left : JSON.stringify(list(left)!.filter((f) => !named.includes(f)));
}
/** And read back. Nothing kept: not known. */
export const unseenFrom = (person: string, kept: string | null | undefined): { unseen?: Unseen } => (kept ? { unseen: { [person]: list(kept)! } } : {});

function put(thread: string, agent: string, row: Row): void {
  if (db) {
    const had = row.unseen
      ? (db.all("SELECT unseen FROM host_agent_read WHERE thread = ? AND agent = ? AND resource_type = ? AND resource_id = ? AND asker = ?", thread, agent, row.type, row.id, row.asker) as Array<{ unseen: string | null }>)[0]
      : undefined;
    db.run(
      "INSERT INTO host_agent_read (thread, agent, resource_type, resource_id, asker, cleared, opened, unseen) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (thread, agent, resource_type, resource_id, asker) DO UPDATE SET cleared = MIN(cleared, excluded.cleared), opened = CASE WHEN opened = 1 OR excluded.opened = 1 THEN 1 ELSE MAX(opened, excluded.opened) END, unseen = CASE WHEN excluded.unseen IS NULL AND unseen IS NOT NULL THEN '[]' ELSE excluded.unseen END",
      thread,
      agent,
      row.type,
      row.id,
      row.asker,
      row.cleared,
      row.opened ?? 0,
      neverSeen(row.unseen, had?.unseen),
    );
    return;
  }
  const k = `${thread} ${agent}`;
  let m = memory.get(k);
  if (!m) {
    if (memory.size >= MAX_MEMORY_CHATS) memory.delete(memory.keys().next().value as string);
    m = new Map();
    memory.set(k, m);
  }
  const at = `${row.type} ${row.id} ${row.asker}`;
  m.set(at, { ...row, cleared: Math.min(row.cleared, m.get(at)?.cleared ?? 1), opened: both(row.opened ?? 0, m.get(at)?.opened ?? 0), unseen: neverSeen(row.unseen, m.get(at)?.unseen) });
}

// Opening a goal is noted as the chat or the project it hangs on, for who may open that may open the goal. Beside that note stands a row that says so, as long as it is all the agent had of it here.
// Any real read of the same thing takes the row away. Without it the thing counts as read, so a stop between the two writes, or a note from before there were such rows, only means a question more.
// The row keeps, in `unseen`, who could open the goal then. Opened again: only who could each time, for the words may be from either. Not known once: nobody.
const GOAL = "^goal:";
const goalMark = (r: { type: string; id: string | null }): string => `${GOAL}${r.type}:${r.id ?? ""}`;

/** Is this somebody (`<person>`, or `<place>:<person>` for who finds only its chat, task or folder) among these? Who could open all of the goal could read it in any place. */
const among = (who: readonly string[], p: string): boolean => who.includes(p) || who.includes(p.slice(p.indexOf(":") + 1));
/** Can nobody open it now who could not then? */
const nobodyNew = (then: readonly string[], now: readonly string[] | null): boolean => now !== null && now.length > 0 && now.every((p) => among(then, p));

/** Call this when an agent is about to be given words in one of these chats, and what it answers when it has them. Any of them can hold words of a goal it opened there before: a list, the answer to
 * a change, what it wakes to. So only who could open that goal before and after counts as somebody who could read them. Also for the chats linked to it, whose words it is handed. */
export function goalsNow(threads: readonly string[]): () => void {
  if (goalPeople === null) return () => undefined;
  const people = goalPeople;
  const marks = (): Array<[string, Row & { agent: string }]> => [...new Set(threads.flatMap((t) => [t, ...kinOf(t)]))].flatMap((t) => goalMarksIn(t).map((m): [string, Row & { agent: string }] => [t, m]));
  const before = new Map([...new Set(marks().map(([, m]) => m.id))].map((goal) => [goal, people(goal) ?? []]));
  return () => {
    for (const [thread, { agent, ...mark }] of marks()) {
      const then = list(mark.unseen) ?? [];
      if (then.length === 0) continue;
      const left = [before.get(mark.id), people(mark.id) ?? []].reduce<readonly string[]>((had, now) => (now ? whoBoth(had, now) : had), then);
      if (left.length === then.length && left.every((p) => then.includes(p))) continue;
      // a stop between the two leaves no row, and then the goal counts as read: a question more
      forgetRead(thread, agent, mark);
      put(thread, agent, { ...mark, unseen: JSON.stringify(left) });
    }
  };
}
const whoBoth = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a.filter((p) => among(b, p)), ...b.filter((p) => among(a, p))])];
const goalMarksIn = (thread: string): Array<Row & { agent: string }> =>
  db
    ? (db.all("SELECT agent, resource_type AS type, resource_id AS id, asker, cleared, unseen FROM host_agent_read WHERE thread = ? AND resource_type LIKE '^goal:%'", thread) as Array<Row & { agent: string }>)
    : [...memory].flatMap(([k, m]) => (k.startsWith(`${thread} `) ? [...m.values()].filter((r) => r.type.startsWith(GOAL)).map((r) => ({ ...r, agent: k.slice(thread.length + 1) })) : []));

/** What this chat holds only because this goal was opened, as type:id. Not when another goal hangs on it too, when words from another chat came along that may rest on it, or when somebody can open the goal now who could not then (`now`: who can). */
export function onlyOpened(thread: string, agent: string, goal: string, now: () => readonly string[] | null): string[] {
  const marks = rowsOf(thread, agent).filter((r) => r.type.startsWith(GOAL));
  const mine = marks.filter((m) => !marks.some((o) => o.type === m.type && o.id !== goal));
  if (mine.length === 0) return [];
  const along = new Set([...rowsOf(thread, ""), ...kinOf(thread).flatMap(allRowsOf)].map(goalMark));
  const people = now();
  return mine.filter((m) => !along.has(m.type) && nobodyNew(list(m.unseen) ?? [], people)).map((m) => m.type.slice(GOAL.length));
}

/** Keep reads. Answers the ones the chat did not hold before, as `type:id`. `opened`, `unseen`: as it was when it was read first, somewhere else. */
export function keepReads(n: Omit<Note, "resource">, reads: readonly (Note["resource"] & { opened?: boolean; unseen?: Unseen; goal?: string; openers?: readonly string[] })[], cleared: boolean): Set<string> {
  const all = rowsOf(n.thread, n.agent);
  const rows = all.filter((r) => !r.type.startsWith(GOAL));
  let marks = all.filter((r) => r.type.startsWith(GOAL));
  const had = new Set(rows.map((r) => `${r.type}:${r.id}`));
  const fresh = new Set<string>();
  // counted apart: a long list of names must not make a chat count as one that read too much
  const sortOf = (r: { type: string }) => (isName(r) ? "names" : isGiven(r) ? "given" : isHanded(r) ? "handed" : "words");
  const room = { names: MAX_PER_CHAT, given: MAX_PER_CHAT, handed: MAX_PER_CHAT, words: MAX_PER_CHAT };
  for (const r of rows) room[sortOf(r)] -= 1;
  const unlisted = { type: "*", id: null };
  const past = { names: asName(unlisted).type, given: asGiven(unlisted).type, handed: asHanded(null).type, words: unlisted.type };
  for (const r of reads) {
    const at = `${r.type}:${r.id ?? ""}`;
    const itsMarks = marks.filter((m) => m.type === goalMark(r));
    const onlyGoal = r.goal !== undefined && (itsMarks.length > 0 || (!had.has(at) && !fresh.has(at)));
    if (!onlyGoal && itsMarks.length > 0) {
      for (const m of itsMarks) forgetRead(n.thread, n.agent, m);
      marks = marks.filter((m) => !itsMarks.includes(m));
    }
    if (!had.has(at) && !fresh.has(at)) {
      const sort = sortOf(r);
      if (room[sort] <= 0) {
        put(n.thread, n.agent, { type: past[sort], id: "", asker: "", cleared: 0 });
        continue;
      }
      room[sort] -= 1;
      fresh.add(at);
    }
    const unseen = r.unseen?.[n.asker] ?? unseenNow(n.asker, r);
    put(n.thread, n.agent, { type: r.type, id: r.id ?? "", asker: n.asker, cleared: cleared ? 1 : 0, opened: r.opened === true ? 1 : marked(n.asker, r), unseen: unseen && JSON.stringify(unseen) });
    if (onlyGoal) {
      const mark: Row = { type: goalMark(r), id: r.goal!, asker: "", cleared: 0, unseen: JSON.stringify(r.openers ?? []) };
      put(n.thread, n.agent, mark);
      marks.push(mark);
    }
  }
  return fresh;
}

/** Keep which facts memory put in front of a turn by itself. */
export const keepHanded = (n: Omit<Note, "resource">, facts: readonly string[]): void => void keepReads(n, facts.map(asHanded), false);
/** The facts this chat was handed. Null among them: there were more than the list holds. */
export const handedIn = (thread: string, agent: string): Array<string | null> => everyKept(thread, agent).filter(isHanded).map((r) => r.id);

export function forgetRead(thread: string, agent: string, r: { type: string; id: string }): void {
  if (db)
    db.run(
      "DELETE FROM host_agent_read WHERE thread = ? AND agent = ? AND resource_type = ? AND resource_id = ?",
      thread,
      agent,
      r.type,
      r.id,
    );
  else for (const [at, row] of memory.get(`${thread} ${agent}`) ?? []) if (row.type === r.type && row.id === r.id) memory.get(`${thread} ${agent}`)!.delete(at);
}

/** The agents that have read something in this chat. */
export const readersIn = (thread: string): string[] =>
  db
    ? (db.all("SELECT DISTINCT agent FROM host_agent_read WHERE thread = ?", thread) as Array<{ agent: string }>).map((r) => r.agent)
    : [...memory.keys()].filter((k) => k.startsWith(thread)).map((k) => k.slice(thread.length + 1));

/** What a line quoted from a chat may be made from. A person's own message: nothing more. An agent's words, or what one of its tools gave (kept under the person it was for): all that agents read there. */
export const behindQuote = (q: { threadId: string; source: string; author: { kind: string } }): Array<KeptRead & { agent: string }> =>
  q.source === "message" && q.author.kind === "person"
    ? []
    : readersIn(q.threadId).flatMap((agent) => keptReads(q.threadId, agent).map((r) => ({ ...r, agent })));

// A helper chat and the chat it works for read as one: each is handed the other's words (the brief going down, the answer coming back), whichever agent works in them.
// The link is a row of its own under no agent, written both ways, so it is found by the same key as a read.
const KIN = "^kin";

export function linkReads(a: string, b: string): void {
  put(a, "", { type: KIN, id: b, asker: "", cleared: 0 });
  put(b, "", { type: KIN, id: a, asker: "", cleared: 0 });
}

/** Words were put somewhere else: that place now holds what their writer had read, for whoever works there. One way only, as it stands now. */
export function handOn(from: string, agent: string, to: string, except?: ReadonlySet<string>): void {
  if (from === to) return;
  for (const r of everyKept(from, agent).filter((x) => !except?.has(`${x.type}:${x.id ?? ""}`))) for (const asker of r.askers) put(to, "", { type: r.type, id: r.id ?? "", asker, cleared: 0, opened: r.opened[asker] ?? 0, unseen: r.unseen?.[asker] ? JSON.stringify(r.unseen[asker]) : null });
}

/** A chat that starts with words of another one (a copy, or one carried on from a message) holds all that agents had read there. What is read in it later stays its own. */
export function startsWith(from: string, to: string): void {
  for (const agent of new Set(["", ...readersIn(from)])) handOn(from, agent, to);
}

/** The other chats linked to this one, through as many links as there are. */
function kinOf(thread: string): string[] {
  const seen = new Set([thread]);
  for (const t of seen) for (const r of rowsOf(t, "")) if (r.type === KIN) seen.add(r.id);
  seen.delete(thread);
  return [...seen];
}

const allRowsOf = (thread: string): Row[] =>
  db
    ? (db.all("SELECT resource_type AS type, resource_id AS id, asker, cleared, opened, unseen FROM host_agent_read WHERE thread = ?", thread) as Row[])
    : [...memory].flatMap(([k, m]) => (k.startsWith(`${thread} `) ? [...m.values()] : []));

/** How the store asks whether somebody can open a thing. While access is read again the answer is not known, and that is said: a plain no would let what they could open pass as never theirs. */
export const asksAccess =
  (stale: (person: string) => boolean, may: (person: string, r: Thing) => boolean) =>
  (person: string, r: Thing): boolean => {
    if (stale(person)) throw new Error("access is being read again");
    return may(person, r);
  };

/** A thing kept, once for each person it was read for. */
export const perAsker = (r: KeptRead): Array<Thing & { person: string; opened?: boolean; unseen?: Unseen }> =>
  r.askers.map((person) => ({ type: r.type, id: r.id, person, ...(r.opened[person] === 1 ? { opened: true } : {}), ...(r.unseen?.[person] ? { unseen: { [person]: r.unseen[person] } } : {}) }));

/** The same thing, now given to `asker` in words: the agent knows of it what the person it was read for saw. Not known what somebody else saw: all of it. */
export function givenTo(asker: string, r: ReturnType<typeof perAsker>[number]): Thing & { opened?: boolean; unseen?: Unseen } {
  const own = r.person === asker;
  const unseen = nameless(r).type === "record" ? (r.unseen?.[r.person] ?? (own ? undefined : [])) : undefined;
  return { type: r.type, id: r.id, ...(own && r.opened ? { opened: true } : {}), ...(unseen ? { unseen: { [asker]: unseen } } : {}) };
}

function rowsAbout(id: string): Array<{ row: Row; set: (to: Opened) => void }> {
  if (db) {
    const at = db;
    return (at.all("SELECT DISTINCT resource_type AS type, resource_id AS id, asker, opened FROM host_agent_read WHERE resource_id = ? AND opened > 0", id) as Row[]).map((row) => ({
      row,
      set: (to) => void at.run("UPDATE host_agent_read SET opened = ? WHERE resource_id = ? AND resource_type = ? AND asker = ? AND opened = ?", to, id, row.type, row.asker, row.opened ?? 0),
    }));
  }
  return [...memory.values()].flatMap((m) => [...m.values()].filter((r) => r.id === id && (r.opened ?? 0) > 0).map((row) => ({ row, set: (to: Opened) => void (row.opened = to) })));
}

/** Call this just before things are thrown away. After it nobody can open them, which is not the same as closed to somebody: who still could keeps what the agent read of them. */
export function leaving(ids: readonly string[]): void {
  for (const id of ids) for (const { row, set } of rowsAbout(id)) if (row.opened === 1 && opensNow(row.asker, row) === true) set(2);
}
/** Call this when they are put back: from then on they can be closed to somebody again. */
export function putBack(ids: readonly string[]): void {
  for (const id of ids) for (const { row, set } of rowsAbout(id)) if (row.opened === 2) set(1);
}

/** What this chat holds of what was read. Names an agent only saw in a list, and what it was handed, are left out: they hold no write back (seams/answer-names.ts). */
export const keptReads = (thread: string, agent: string): KeptRead[] => allKept(thread, agent).filter((r) => !isName(r) && !isGiven(r));

/** The same, with the names and the memory. */
export const allKept = (thread: string, agent: string): KeptRead[] => everyKept(thread, agent).filter((r) => !isHanded(r));

function everyKept(thread: string, agent: string): KeptRead[] {
  const out = new Map<string, KeptRead>();
  // "cleared" was judged against the readers of the chat it was read in, so from another chat it counts as not cleared
  const kin = kinOf(thread).flatMap((t) => allRowsOf(t).map((r) => ({ ...r, cleared: 0 })));
  for (const r of [...rowsOf(thread, agent), ...rowsOf(thread, ""), ...kin]) {
    if (r.type === KIN || r.type.startsWith(GOAL)) continue;
    const at = `${r.type} ${r.id}`;
    const have = out.get(at);
    const kept = have?.unseen?.[r.asker];
    const unseen = neverSeen(r.unseen, have?.askers.includes(r.asker) ? (kept ? JSON.stringify(kept) : null) : undefined);
    const known = unseen === null ? {} : { unseen: { ...have?.unseen, [r.asker]: JSON.parse(unseen) as string[] } };
    if (!have) out.set(at, { type: r.type, id: r.id === "" ? null : r.id, cleared: r.cleared === 1, askers: [r.asker], opened: { [r.asker]: r.opened ?? 0 }, ...known });
    else {
      have.cleared = have.cleared && r.cleared === 1;
      have.askers.push(r.asker);
      Object.assign(have, known);
      have.opened[r.asker] = both(have.opened[r.asker] ?? 0, r.opened ?? 0);
    }
  }
  return [...out.values()];
}
