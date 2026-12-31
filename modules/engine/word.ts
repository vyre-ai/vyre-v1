// Whose word a piece of work is. A person types a prompt or presses an answer, and what comes of it is still their work: a helper's report, a long command that ended, a held step they answered, a try after a stop. The server
// writes that down where the work is lined up and copies it from the turn that made it, so it can be read however many hops later and after a restart. Nothing an agent sends is read here.
//   a message    is the word of the person who typed or pressed it. Pressed (or a bare yes) after words from outside had come in, each serious step is looked at first (look). One an agent wrote is the word of the turn it was written in (engine_word).
//   a wake       carries the word of the work it goes on with (engine_thread_queue.word_by), or of the routine, goal or task it was made for.
//   a turn       that reads several is one person's word only when each of them is.
// No mark is no word: a stranger's mail, another person, an agent that began by itself.
import type { Word } from "../../agent/src/turn-engine/types.ts";
import { isEngineCall, isOwnPress, isTrustedService } from "../../lib/trust.ts";
import type { Db } from "./projections.ts";

export type { Word };
/** The turn a call was made in, as the engine stamped it: the chat, the agent and the row of its queue. */
export interface InTurn {
  threadId: string;
  agentId: string;
  row: number;
}
type Row = Record<string, unknown>;
const KEEP_MS = 7 * 24 * 3600 * 1000;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const first = (db: Db, sql: string, ...args: unknown[]): Row | undefined => db.all(sql, ...args)[0] as Row | undefined;
const rowAt = (db: Db, threadId: string, qseq: number): Row | undefined =>
  first(db, "SELECT * FROM engine_thread_queue WHERE thread_id = ? AND qseq = ?", threadId, qseq);

const wordIn = (r: Row): Word => ({ person: str(r["word_by"]), root: str(r["word_root"]), ...(Number(r["word_look"]) === 1 ? { look: true as const } : {}) });

/** The word kept under an id: a message an agent wrote, a wait it began. */
export function keptWord(db: Db, id: string): Word | undefined {
  const r = first(db, "SELECT word_by, word_root, word_look FROM engine_word WHERE id = ?", id);
  return r ? wordIn(r) : undefined;
}

/** The word a message is: its person's, when they typed or pressed it, or the one it was handed when an agent wrote it. */
export function wordOfMessage(db: Db, threadId: string, messageId: string): Word | undefined {
  const own = first(
    db,
    `SELECT m.author_id, COALESCE(p.own, 1) AS own FROM engine_messages m LEFT JOIN engine_pressed_message p ON p.message_id = m.id
     WHERE m.id = ? AND m.thread_id = ? AND m.author_kind = 'person' AND (p.message_id IS NOT NULL OR m.id IN (SELECT message_id FROM engine_typed_message))`,
    messageId,
    threadId,
  );
  return own ? { person: str(own["author_id"]), root: messageId, ...(Number(own["own"]) === 1 ? {} : { look: true as const }) } : keptWord(db, messageId);
}

function wordAlone(db: Db, r: Row): Word | undefined {
  const messageId = str(r["message_id"]);
  const word =
    str(r["word_by"]) !== ""
      ? wordIn(r)
      : Number(r["routine"]) === 1 || messageId === ""
        ? undefined
        : wordOfMessage(db, str(r["thread_id"]), messageId);
  // it runs for the person whose word it is, or it is not their work
  return word?.person === str(r["from_principal"]) ? word : undefined;
}

/** The word of a turn: its own row, and everything that was read in it. */
export function wordOfRow(db: Db, threadId: string, qseq: number): Word | undefined {
  const row = rowAt(db, threadId, qseq);
  const word = row && wordAlone(db, row);
  if (!word) return undefined;
  const read = db.all(
    "SELECT * FROM engine_thread_queue WHERE thread_id = ? AND folded_into = ? AND state = 'consumed'",
    threadId,
    qseq,
  ) as Row[];
  const words = [word, ...read.map((r) => wordAlone(db, r))];
  return oneWord(words) && looked(word, words);
}
/** Looked at when any of them is. */
const looked = (word: Word, all: readonly (Word | undefined)[]): Word => (all.some((w) => w?.look) ? { ...word, look: true } : word);

/** The one word of several, or none when any has none or they are not one person's. */
export const oneWord = (words: readonly (Word | undefined)[]): Word | undefined => {
  const last = words.at(-1);
  return last && words.every((w) => w?.person === last.person) ? looked(last, words) : undefined;
};

/** The word of work that goes on with all of these turns. */
export const wordAfter = (db: Db, threadId: string, after: readonly number[]): Word | undefined =>
  oneWord(after.map((q) => wordOfRow(db, threadId, q)));

/** The queue row a turn was started for. */
export function rowOfTurn(db: Db, threadId: string, turnId: string): number | undefined {
  const r = first(
    db,
    "SELECT COALESCE(row_qseq, qseq) AS q FROM engine_turns WHERE turn_id = ? AND thread_id = ?",
    turnId,
    threadId,
  );
  return r === undefined ? undefined : Number(r["q"]);
}

/** The row an agent is in now, in a chat, or was in last. */
export function lastRow(db: Db, threadId: string, agentId: string): number | undefined {
  const r = first(
    db,
    "SELECT qseq FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND folded_into IS NULL AND state <> 'queued' ORDER BY (state IN ('running', 'stopping')) DESC, qseq DESC LIMIT 1",
    threadId,
    agentId,
  );
  return r === undefined ? undefined : Number(r["qseq"]);
}

/** Was this call made in the turn of this row? One of a turn that was stopped can still be on its way when the next one runs. */
export const madeInRow = (row: Row, stamp: { row?: number | undefined } | undefined): boolean =>
  stamp?.row === undefined || stamp.row === Number(row["qseq"]);

/** What an agent made in a turn (a message, a wait) carries that turn's word. The first one stands. */
export function keepWord(db: Db, made: { id: string; threadId: string }, by: InTurn | undefined, now: number): void {
  if (!by || rowAt(db, by.threadId, by.row)?.["agent_id"] !== by.agentId) return;
  const word = wordOfRow(db, by.threadId, by.row);
  if (!word) return;
  db.run(
    "INSERT OR IGNORE INTO engine_word (id, thread_id, word_by, word_root, word_look, at) VALUES (?, ?, ?, ?, ?, ?)",
    made.id,
    made.threadId,
    word.person,
    word.root,
    word.look ? 1 : 0,
    now,
  );
}

/** A message that came with the word it is (a step of an automation): only its author's own. The first one stands. */
export function handWord(
  db: Db,
  made: { id: string; threadId: string; author: string },
  word: { person: string; root: string; look?: boolean } | undefined,
  now: number,
): void {
  if (!word || word.person !== made.author) return;
  db.run(
    "INSERT OR IGNORE INTO engine_word (id, thread_id, word_by, word_root, word_look, at) VALUES (?, ?, ?, ?, ?, ?)",
    made.id,
    made.threadId,
    word.person,
    word.root,
    word.look ? 1 : 0,
    now,
  );
}

/** Who saves something that starts agents later: the caller as the server knows it. */
export interface Saver {
  principal: { kind: string; id: string };
  origin?: string | undefined;
  actingFor?: string | undefined;
  approvedBy?: string | undefined;
  thread?: string | undefined;
  turn?: { row?: number | undefined } | undefined;
  depth?: number | undefined;
  forwarded?: boolean | undefined;
}
const turnOf = (db: Db, by: Saver): Word | undefined =>
  by.thread !== undefined && by.turn?.row !== undefined && rowAt(db, by.thread, by.turn.row)?.["agent_id"] === by.principal.id
    ? wordOfRow(db, by.thread, by.turn.row)
    : undefined;
/** The wakes of this goal or task that did not end yet read what it says now, so they have no more of the person's word than it has. */
function lineToo(db: Db, id: string, had: Word | undefined, now: Word | undefined, threadId: string): void {
  if (!had || (now?.person === had.person && !now.look)) return;
  const set = now?.person === had.person ? "word_look = 1" : "word_by = NULL, word_root = NULL";
  const open = `UPDATE engine_thread_queue SET ${set} WHERE state IN ('queued', 'running', 'stopping') AND word_by IS NOT NULL AND`;
  if (id.startsWith("gol_")) db.run(`${open} about LIKE 'goal:%' AND (thread_id = ? OR word_root IN (?, ?))`, threadId, id, had.root);
  else db.run(`${open} substr(about, 1, ?) = ?`, id.length + 6, `task:${id}:`);
}
/**
 * The words of a goal or a task were saved. They are the word of the person who saved them by hand or said yes to them, or of the turn an agent wrote them in. An agent that changes only a part of what was nobody's word does
 * not make it one. A person who saves a part of what was not all theirs has not read the rest, so it is theirs with a look at each serious step, and a look once needed stays. What is changed outside a person's work is nobody's until they save it again. The server's own change of its own things leaves what stands; what it makes for a goal has the goal's word (`like`).
 */
export function setWord(
  db: Db,
  by: Saver,
  saved: { id: string; threadId?: string; made?: boolean; like?: string },
  now: number,
): void {
  const had = keptWord(db, saved.id);
  let word: Word | undefined;
  if (isOwnPress(by)) word = { person: by.principal.id, root: saved.id };
  else if (by.approvedBy?.startsWith("usr_")) word = { person: by.approvedBy, root: saved.id };
  else if (by.principal.kind === "agent") {
    word = turnOf(db, by);
    if (saved.made !== true && had?.person !== word?.person) word = undefined;
  } else if (saved.like !== undefined) word = keptWord(db, saved.like);
  else if (isTrustedService(by.principal as Parameters<typeof isTrustedService>[0])) return;
  if (word && saved.made !== true && (had?.person !== word.person || had.look)) word = { ...word, look: true };
  dropWord(db, saved.id);
  lineToo(db, saved.id, had, word, saved.threadId ?? "");
  if (word)
    db.run(
      "INSERT INTO engine_word (id, thread_id, word_by, word_root, word_look, at) VALUES (?, ?, ?, ?, ?, ?)",
      saved.id,
      saved.threadId ?? "",
      word.person,
      word.root,
      word.look ? 1 : 0,
      now,
    );
}

/**
 * Something a later wake reads was changed: a note, a step, a hand-in, a card under it. It never gives a word. It stays the word it was only when the one who changes it is that person, by hand, by their yes or in a turn that is
 * their word; the server's own books leave it. A wake that waits in line reads the new text too, so its row goes the same way.
 */
export function touchWord(db: Db, by: Saver, ids: readonly string[]): void {
  if (isEngineCall(by as Parameters<typeof isEngineCall>[0]) || isTrustedService(by.principal as Parameters<typeof isTrustedService>[0])) return;
  const turn = by.principal.kind === "agent" ? turnOf(db, by) : undefined;
  const person = isOwnPress(by) ? by.principal.id : by.approvedBy?.startsWith("usr_") ? by.approvedBy : turn?.person;
  for (const id of new Set(ids)) {
    const had = keptWord(db, id);
    if (!had) continue;
    const theirs = had.person === person;
    if (theirs && (had.look || !turn?.look || turn.person !== person)) continue;
    const thread = str(first(db, "SELECT thread_id FROM engine_word WHERE id = ?", id)?.["thread_id"]);
    if (theirs) db.run("UPDATE engine_word SET word_look = 1 WHERE id = ?", id);
    else dropWord(db, id);
    lineToo(db, id, had, theirs ? { ...had, look: true } : undefined, thread);
  }
}

/** Messages are read when they come in, and the row they start keeps the word: old ones go, a few with each new one. A wait keeps its own until it ends (dropWord). */
export function pruneWords(db: Db, now: number): void {
  db.run(
    "DELETE FROM engine_word WHERE id IN (SELECT id FROM engine_word WHERE at < ? AND id LIKE 'msg%' LIMIT 200)",
    now - KEEP_MS,
  );
}
export const dropWord = (db: Db, id: string): void => void db.run("DELETE FROM engine_word WHERE id = ?", id);
