// An agent's watcher on "something happening" (agents.routine.save, kind watch, on happening): which news it may name, what it may be narrowed by, and what its owner must be able to open. The news is the list in
// lib/happenings.ts, and records, which automations start on by their own trigger.
import { HAPPENINGS, HAPPENING_EVENTS, NEVER_STARTS, valueProblem } from "./happenings.ts";
import { nearest } from "./flow-reads.ts";

const RECORD_NEWS: Readonly<Record<string, string>> = { "record.created": "A record is made", "record.updated": "A record changes", "record.deleted": "A record is deleted" };
const RECORD_PARTS = ["type", "recordId"] as const;

export const NEWS_EVENTS: readonly string[] = [...Object.keys(RECORD_NEWS), ...HAPPENING_EVENTS];
export const isRecordNews = (event: string): boolean => Object.hasOwn(RECORD_NEWS, event);
/** The news as a sentence a person reads. */
export const newsWords = (event: string): string | undefined => RECORD_NEWS[event] ?? (Object.hasOwn(HAPPENINGS, event) ? HAPPENINGS[event]!.words : undefined);
const partsOf = (event: string): readonly string[] => (isRecordNews(event) ? RECORD_PARTS : HAPPENINGS[event]!.carries);

/** What is wrong with the news a watcher names, said so the next try works. Undefined: nothing. */
export function newsProblem(event: unknown, where: unknown): string | undefined {
  if (typeof event !== "string" || event === "") return `Say what has to happen in watch.event, such as "file.created" or "record.updated". It can be: ${NEWS_EVENTS.join(", ")}.`;
  if (newsWords(event) === undefined) {
    if (Object.hasOwn(NEVER_STARTS, event)) return `"${event}" can not start a routine: ${NEVER_STARTS[event]}.`;
    const near = nearest(event, NEWS_EVENTS);
    return `"${event}" is not something a routine can watch.${near ? ` Did you mean "${near}"?` : ""} It can be: ${NEWS_EVENTS.join(", ")}.`;
  }
  const w = (where ?? {}) as Record<string, unknown>;
  const parts = partsOf(event);
  for (const [k, v] of Object.entries(w)) {
    if (!parts.includes(k)) return `"${newsWords(event)}" does not carry "${k}". watch.where can look at: ${parts.join(", ")}.`;
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") return `watch.where.${k} takes one value, not a list or a set.`;
  }
  const wrong = valueProblem(event, w);
  if (wrong) return wrong;
  if (isRecordNews(event)) {
    if (w["type"] === undefined && w["recordId"] === undefined) return "Say which records: where.type or where.recordId. Without it every change to any record would start it.";
    if (w["type"] === undefined) return 'Say the type of that record too, in where.type, such as {"type":"contact","recordId":"rec_..."}.';
  }
  return undefined;
}

/** Is this the news the watcher waits for? */
export function newsMatches(event: string, where: Readonly<Record<string, unknown>> | undefined, payload: Readonly<Record<string, unknown>>): boolean {
  const is = isRecordNews(event) ? undefined : HAPPENINGS[event];
  return Object.entries({ ...is?.only, ...is?.defaults, ...where }).every(([k, v]) => payload[k] === v);
}

/** The parts of a where that name one thing, and what kind of thing that is. */
const NAMES: Readonly<Record<string, string>> = {
  agentId: "agent",
  channelId: "channel",
  calendarId: "calendar",
  eventId: "calendar_event",
  threadId: "thread",
  fileId: "file",
  templateFileId: "file",
  folderId: "folder",
  recordId: "record",
  contactId: "record",
  projectId: "project",
  taskId: "task",
  formId: "form",
  siteId: "site",
};
/** The things a where names: the owner must be able to open each when the watcher is saved. */
export const namedThings = (where: Readonly<Record<string, unknown>> | undefined): { type: string; id: string }[] =>
  Object.entries(where ?? {}).flatMap(([k, v]) => (Object.hasOwn(NAMES, k) && typeof v === "string" ? [{ type: NAMES[k]!, id: v }] : []));
