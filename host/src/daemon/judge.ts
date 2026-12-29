// Which held steps the small model may look at in Auto and Never ask (modules/gate/handlers/judge.ts asks it). Code decides this, not the model: a closed list of steps that only add to the person's own files,
// with every field that could reach somebody else left out. A field, a capability or a file that is not plainly safe here keeps asking.
import { worksForPerson, type AsPerson } from "./auto-free.ts";
import type { CtxSeed } from "../invoke.ts";

export interface JudgeStep {
  threadId: string;
  agentId: string;
  capability: string;
  step: string;
}

type Row = Record<string, unknown>;
type Test = (input: Row, person: string, as: AsPerson) => boolean | Promise<boolean>;

const rec = (v: unknown): Row => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const only = (i: Row, keys: readonly string[]): boolean =>
  Object.keys(i).every((k) => i[k] === undefined || keys.includes(k));
const fields =
  (...keys: string[]): Test =>
  (i) =>
    only(i, ["connectionId", "idempotencyKey", ...keys]);

/** A cell that a spreadsheet would run. A formula can send what is in the sheet to any address. */
const runs = (cell: unknown): boolean => {
  if (typeof cell !== "string") return true;
  const s = cell.trimStart();
  return /^[=+@-]/.test(s) && !/^[+-]?[\d.,]+%?$/.test(s);
};

/** The account is this person's own. A Space account is shared, so what lands on it is not only theirs. */
const own = async (connectionId: unknown, person: string, as: AsPerson): Promise<boolean> => {
  try {
    const owner = rec(rec(rec(await as("connections.get", { connectionId }, person)).connection).owner);
    return owner.kind === "person" && owner.id === person;
  } catch {
    return false;
  }
};

/** Only the owner can see it: one permission, and it is the owner's, and no revision is published to the web (which no permission shows). */
const unshared = async (connectionId: unknown, fileId: unknown, person: string, as: AsPerson): Promise<boolean> => {
  try {
    const got = rec(await as("google.drive.get_permissions", { connectionId, fileId }, person));
    const all = Array.isArray(got.permissions) ? got.permissions.map(rec) : [];
    if (got.nextPageToken !== undefined || all.length !== 1 || all[0]!.role !== "owner" || all[0]!.type !== "user") return false;
    const { revisions } = rec(await as("google.drive.list_revisions", { connectionId, fileId }, person));
    return Array.isArray(revisions) && !revisions.some((r) => rec(r).published === true);
  } catch {
    return false; // what cannot be read is not known to be private
  }
};

const LIST: ReadonlyMap<string, Test> = new Map<string, Test>([
  // new things, in the person's own top folder: a parent folder may be one that others see
  ["google.docs.create_document", fields("title")],
  ["google.sheets.create_spreadsheet", fields("title")],
  ["google.drive.create_folder", fields("name")],
  // their own calendar, nobody invited
  [
    "google.calendar.create_event",
    (i) =>
      only(i, ["connectionId", "idempotencyKey", "calendarId", "summary", "description", "location", "start", "end", "sendUpdates"]) &&
      i.calendarId === "primary" &&
      (i.sendUpdates === undefined || i.sendUpdates === "none") &&
      [i.start, i.end].every((t) => only(rec(t), ["date", "dateTime", "timeZone"])),
  ],
  [
    "google.docs.insert_text",
    async (i, person, as) =>
      only(i, ["connectionId", "idempotencyKey", "documentId", "text", "where", "anchor", "matchCase"]) &&
      (await unshared(i.connectionId, i.documentId, person, as)),
  ],
  [
    "google.sheets.append_values",
    async (i, person, as) =>
      only(i, ["connectionId", "idempotencyKey", "spreadsheetId", "range", "values"]) &&
      Array.isArray(i.values) &&
      i.values.every((r) => Array.isArray(r) && !r.some(runs)) &&
      (await unshared(i.connectionId, i.spreadsheetId, person, as)),
  ],
]);

/** A step longer than this is not shown to the model in part: it asks. */
const LONGEST = 4000;

/** What the model is shown, or null when this step is not one it may look at. */
export async function judgeable(
  cap: string,
  input: unknown,
  seed: CtxSeed,
  as: AsPerson | undefined,
): Promise<JudgeStep | null> {
  const test = LIST.get(cap);
  if (!test || !as || seed.depth || !worksForPerson(seed)) return null;
  if (!(await test(rec(input), seed.actingFor!, as)) || !(await own(rec(input).connectionId, seed.actingFor!, as))) return null;
  const { connectionId: _c, idempotencyKey: _k, ...shown } = rec(input);
  const step = JSON.stringify(shown);
  return step.length > LONGEST ? null : { threadId: seed.thread!, agentId: seed.principal.id, capability: cap, step };
}
