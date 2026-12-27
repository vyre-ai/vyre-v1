// What the steps of a Run were shown. It goes on into the next steps, and nothing there says where it came from, so it is noted here, by the same rule as what an agent reads in a chat (answer-found.ts).
import { foundIn, gaveOf } from "./answer-found.ts";

type Thing = { type: string; id: string | null };
type TypeOf = (id: string) => string | undefined;

/** What one read of a step showed: the place it looked in, also when nothing was found there, and each thing in the answer. */
export function shownTo(cap: string, about: Thing | null, answer: unknown, typeOf: TypeOf): Thing[] {
  const things = about === null ? gaveOf(cap, { type: "space", id: null }, answer, typeOf) : [{ type: about.type, id: about.id }, ...gaveOf(cap, about, answer, typeOf)];
  return cap === "runs.get" && !toldWhy(answer) ? things.filter((t) => t.type !== "automation") : things;
}

/** A step that starts another automation hears that it goes on or went well, and that is told by what the other Run read, which counts by itself (modules/runs/handlers/step-records.ts). Only when it did not go well do words of that automation come along. */
const toldWhy = (answer: unknown): boolean => !["queued", "running", "waiting", "succeeded"].includes((answer as { run?: { status?: string } } | null)?.run?.status ?? "");

/** What started a Run names. The folder a file is in is not something that was read. */
export function namedAtStart(payload: unknown, typeOf: TypeOf): Thing[] {
  const things = [...foundIn(payload, typeOf, undefined).things].map(([id, type]) => ({ type, id }));
  return things.some((t) => t.type === "file") ? things.filter((t) => t.type !== "folder") : things;
}

/** Changing steps whose answer says nothing about what is in the file or what it is called: a row added, a share given. Every other one does: the file comes back with its name, or a row was there or was not. */
const TELLS_NOTHING = new Set(["sheets.append_rows", "files.share"]);

/** The files a changing step of a Run tells about, and the folder it puts one in: a name that is taken there is refused. Asked before it runs: that it failed says something too. */
export function touchedBy(cap: string, input: unknown, typeOf: TypeOf): Thing[] {
  if (TELLS_NOTHING.has(cap) || typeof input !== "object" || input === null) return [];
  return Object.values(input).flatMap((id) => {
    const type = typeof id === "string" ? typeOf(id) : undefined;
    return type === "file" || type === "folder" ? [{ type, id: id as string }] : [];
  });
}
