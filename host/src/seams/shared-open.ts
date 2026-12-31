// What an agent may open in a chat that others read (invoke.ts, keptFrom). It answers all of them, so a thing one of them may not open is, there, a thing that does not exist: not there, closed to
// the agent and closed to somebody in the chat get this one answer, and nothing tells them apart.

import { othersFirst } from "./others-first.ts";

/** Must be true in all three cases, and must not say which. */
export const NOT_IN_THIS_CHAT =
  "There is nothing here by that name or id that you can open in this chat. Answer with what you have. Do not guess why, and do not say that something is closed or kept back.";

/** The kinds that hold people's words and have an owner. An agent's own tools (its computer, its browser, a skill, a connection) are not here: without them it could not work in a shared chat at all, and
 *  the check on its answer (modules/engine/answer-audience.ts) still holds what it read with them. */
const CONTENT: ReadonlySet<string> = new Set(["thread", "channel", "project", "task", "file", "folder", "record", "note", "mail_message", "mailbox", "calendar"]);
export const opensContent = (r: { type: string; id: string | null }): boolean => r.id !== null && CONTENT.has(r.type);
/** Where something is only put: a post, a file or a mail that goes in does not show what is there. */
const PLACES: ReadonlySet<string> = new Set(["thread", "channel", "folder", "calendar", "mailbox"]);
/** What an agent says about a task it works on. It may do that in a chat others read, also when the task is closed to one of them; it then hears back only what `reportOf` and `refusalStands` leave. */
export const OWN_REPORTS: ReadonlySet<string> = new Set(["tasks.submit", "tasks.ask", "tasks.block", "tasks.working_notes.set"]);
/** Does this action tell what is in the thing it is about? A read does, and so does a change: it answers with the thing as it is now. */
export const tellsOf = (c: { name: string; effects: string }, type: string): boolean => c.effects === "read" || !PLACES.has(type);
/** The fields a change answers with that hold people's words (noteChangedThing). */
export const CHANGE_TELLS: ReadonlySet<string> = new Set(["note", "task", "record", "file", "project"]);
/** Of the answer to such a report: which task, how far it is, and what came of it. Never its words. */
export function reportOf(answer: unknown): unknown {
  if (typeof answer !== "object" || answer === null) return {};
  const { task, ...all } = answer as Record<string, unknown>;
  const { id, state } = (typeof task === "object" && task !== null ? task : {}) as Record<string, unknown>;
  return { task: { id, state }, ...Object.fromEntries(["next", "answerTaskId", "unblockTaskId"].filter((k) => k in all).map((k) => [k, all[k]])) };
}
/** Refusals whose words are always the same, whatever is on the task. Any other one may quote it: the old note, the fields it asks for, the name of a task it waits on. */
const FIXED_REFUSALS: ReadonlySet<unknown> = new Set(["wrong_task", "not_your_turn", "not_work", "wrong_actor", "note_required", "not_open_to_everyone"]);
export const REPORT_REFUSED = "That was not saved. The task is not ready for it, or it asks for something else. In this chat you can not see which.";
/** May the agent hear this refusal of its report as it is? */
export const refusalStands = (e: { code: string; details?: unknown }): boolean =>
  e.code === "validation.field_locked" || FIXED_REFUSALS.has((e.details as { reason?: unknown } | undefined)?.reason);

/** Rows of one table counted for a chat others read, a page at a time. More than this is not counted there: it would hold up everybody else. */
export const COUNT_PAGE = 100;
const COUNT_PAGES = 200;
/** Counts what `left` leaves of each page. Null: too many. */
export async function countLeft(page: (cursor?: string) => Promise<unknown>, left: (rows: unknown) => Promise<unknown>): Promise<number | null> {
  const rowsOf = (v: unknown): number => {
    const rows = (v as { rows?: unknown } | null)?.rows;
    if (!Array.isArray(rows)) throw new Error("a page of records without rows");
    return rows.length;
  };
  let count = 0;
  let cursor: string | undefined;
  for (let n = 0; n < COUNT_PAGES; n++) {
    const got = await page(cursor);
    count += rowsOf(await left(got));
    const next = (got as { next?: unknown }).next;
    if (typeof next !== "string") return count;
    cursor = next;
    await othersFirst();
  }
  return null;
}
/** The kinds whose lines are left out of any list. */
export const holdsContent = (type: string): boolean => CONTENT.has(type) || type === "automation" || type === "run";
/** Does this call look for something: words, or a filter? Then its answer could say whether a guess was right. */
export const asksFor = (input: unknown): boolean => typeof input === "object" && input !== null && ["q", "query", "filter", "ref"].some((k) => k in input);
/** The same kinds by the start of an id, for one that access does not know: a thing that is not there must sound like one that is closed. */
const CONTENT_ID: Readonly<Record<string, string>> = { thr: "thread", chn: "channel", prj: "project", tsk: "task", fil: "file", fld: "folder", rec: "record", mbx: "mailbox", cld: "calendar" };

/** A thing the door can not judge by its id: only the action that opens it knows who may. `open`: that action, asked as each person in the chat. `light`: a cheaper one with the same rule. `filed`: access has it too, under this kind. */
interface Kind {
  open: string;
  light?: string;
  field: string;
  filed?: "automation" | "run";
}
/** By the start of the id, not by action: whatever reads one of these is held to it, also an action that is new. tests/shared-open-kinds.test.ts goes red for a kind nobody has thought about. */
export const OPENED_BY: Readonly<Record<string, Kind>> = {
  gol: { open: "goals.get", light: "goals.board.list", field: "goalId" },
  aut: { open: "automations.get", field: "automationId", filed: "automation" },
  run: { open: "runs.get", field: "runId", filed: "run" },
  cev: { open: "calendar.get_event", field: "eventId" },
  pst: { open: "forum.get", field: "postId" },
  evt: { open: "events.get", field: "eventId" },
  cnv: { open: "inbox.thread", field: "conversationId" },
};
/** Mail read as one whole: its subject, its people and its first words stand above the lines, so with one line closed to somebody in the chat the rest would still tell of it. By the field its lines are in. */
const WHOLE_MAIL: Readonly<Record<string, string>> = { "inbox.thread": "items", "inbox.threads": "threads", "mail.thread.get": "messages" };
export const isWholeMail = (cap: string): boolean => Object.hasOwn(WHOLE_MAIL, cap);
/** Such mail for a chat others read. Null: it is not there. The count can be of a line on another page, so it stays out; so do the newest words (shared-mail.ts). */
export function wholeMail(cap: string, answer: unknown, cut: boolean): unknown {
  const lines = (answer as Record<string, unknown> | null)?.[WHOLE_MAIL[cap]!];
  if (cut || !Array.isArray(lines) || lines.length === 0) return null;
  const { total: _total, ...rest } = answer as Record<string, unknown>;
  return rest;
}
const kindOf = (id: string): Kind | undefined => {
  const at = /^([a-z]{3})_[a-z0-9]+$/.exec(id)?.[1];
  return at !== undefined && Object.hasOwn(OPENED_BY, at) ? OPENED_BY[at] : undefined;
};
/** Every text a call gives alone, in a list, or in one thing it is about ("subject": {type, id}). Not deeper: the steps of an automation somebody writes name things without opening them. */
export function saidIn(input: unknown, depth = 2): string[] {
  if (typeof input === "string") return [input];
  if (Array.isArray(input)) return input.flatMap((v) => saidIn(v, depth));
  return typeof input === "object" && input !== null && depth > 0 ? Object.values(input).flatMap((v) => saidIn(v, depth - 1)) : [];
}
/** The ids of such things that a call names. */
export const namedIn = (input: unknown): string[] => [...new Set(saidIn(input))].filter((v) => kindOf(v) !== undefined);
/** The things with an owner the door knows that a call names, whether or not the action says it opens them. */
export function contentIn(input: unknown, typeOf: (id: string) => string | undefined): { type: string; id: string }[] {
  // the design of an email (emailId) has an id of the same look and is no mail: so a mail goes by the name of its field
  const mail = (input as { messageId?: unknown } | null | undefined)?.messageId;
  const sent = typeof mail === "string" && /^eml_[a-z0-9]+$/.test(mail) ? [{ type: "mail_message", id: mail }] : [];
  const rest = [...new Set(saidIn(input))].flatMap((id) => {
    const at = /^([a-z]{3})_[a-z0-9]+$/.exec(id)?.[1];
    if (at === undefined || !Object.hasOwn(CONTENT_ID, at)) return [];
    const type = typeOf(id) ?? CONTENT_ID[at]!;
    return CONTENT.has(type) ? [{ type, id }] : [];
  });
  return [...sent, ...rest];
}

export interface NamedDeps {
  /** Call as this person, on their own access. Undefined, or a throw: refused. */
  callAs(person: string, cap: string, input: unknown): Promise<unknown>;
  /** Everyone who reads the chat. Null: not known. */
  readers(asker: string, thread: string): Promise<readonly string[] | null>;
  /** Which of these may somebody in the chat not open, by access alone? */
  closed(asker: string, thread: string, things: { type: string; id: string }[]): Promise<readonly unknown[]>;
  /** The chat this automation was made in. */
  madeIn(automationId: string): string | undefined;
}
/** The chats and the automation an opened thing says it belongs to. */
function belongsTo(opened: unknown): string[] {
  const all = typeof opened === "object" && opened !== null ? Object.values(opened) : [];
  return all.flatMap((v: unknown) => {
    if (typeof v !== "object" || v === null) return [];
    const { threadId, subject } = v as { threadId?: unknown; subject?: { id?: unknown } | null };
    return [threadId, subject?.id].filter((x): x is string => typeof x === "string");
  });
}
/** May everybody in this chat open it? "gone": the person who asked may not either, or it is not there. What this chat itself made or works on is its own. */
export async function namedThere(d: NamedDeps, asker: string, thread: string, id: string): Promise<"open" | "closed" | "gone"> {
  const kind = kindOf(id);
  if (!kind) return "open";
  const input = { [kind.field]: id };
  const opens = async (person: string, cap: string): Promise<unknown> => {
    try {
      return await d.callAs(person, cap, input);
    } catch {
      return undefined; // refused, not there or not to be asked: never open
    }
  };
  const opened = await opens(asker, kind.open);
  if (opened === undefined) return "gone";
  const over = belongsTo(opened);
  if (over.includes(thread) || [id, ...over].some((x) => x.startsWith("aut_") && d.madeIn(x) === thread)) return "open";
  // access first: it is quick, and nobody gets a refusal in the log for something they never asked for
  if (kind.filed && (await d.closed(asker, thread, [{ type: kind.filed, id }])).length > 0) return "closed";
  const readers = await d.readers(asker, thread);
  if (readers === null) return "closed";
  for (const p of readers) if (p !== asker && (await opens(p, kind.light ?? kind.open)) === undefined) return "closed";
  return "open";
}
