// An agent can put what is in one thing before more people by writing it into a folder: a PDF, a filled-in document, a saved attachment, a recording. Like a copy, that waits for a person when somebody who may open
// the folder may not open what it is made from.
import type { CtxSeed } from "../invoke.ts";
import { templatesNamed } from "../../../lib/template-name.ts";
import type { NamedTemplate } from "../../../lib/template-name.ts";

type Seed = Pick<CtxSeed, "principal" | "actingFor" | "setupGrant" | "preAuth">;
type Thing = { type: string; id: string };

export type Page = { id: string; access: string };

export interface SaveReach {
  /** Every active person of the company. Throws while that is not known. */
  everyone(): readonly string[];
  /** Those of them who are not guests. */
  members(): readonly string[];
  /** May this person open this, on their own grants? */
  opens(person: string, thing: Thing): boolean;
  /** The pages that show what is in this folder, or this file. Throws when that can not be read. */
  pagesOn(id: string): readonly Page[];
  /** The mailboxes a message is in; undefined when there is no such message. */
  mailboxesOf(messageId: string): readonly string[] | undefined;
  /** What this filled document would print, in one word, for each of these people on their own access (undefined: the server's own read). Throws when one of them can not make it. */
  printed(ask: Record<string, unknown>, people: readonly (string | undefined)[]): Promise<readonly (string | undefined)[]>;
}

/** What a move needs besides: moved, a thing takes the rights of the folder it goes to. */
export interface MoveReach extends Omit<SaveReach, "mailboxesOf" | "printed"> {
  /** May this person change this, on their own grants? */
  changes(person: string, thing: Thing): boolean;
}

/** A page anybody on the internet can open, with or without a password. */
export const openOutside = (page: Page): boolean => page.access === "public" || page.access === "password";

/** Moved or copied into another folder: does a page there show it to somebody who can not open it now? A page that shows it already shows nothing new. */
export function pagesWiden(reach: Omit<SaveReach, "mailboxesOf" | "printed">, from: Thing, toFolder: string, asker: string | undefined): boolean {
  const before = reach.pagesOn(from.id);
  const pages = reach.pagesOn(toFolder).filter((x) => !before.some((b) => b.id === x.id));
  if (pages.length === 0) return false;
  if (pages.some(openOutside)) return true;
  const through = (p: string, all: readonly Page[]): boolean => all.some((x) => reach.opens(p, { type: "site", id: x.id }));
  return reach.everyone().some((p) => p !== asker && through(p, pages) && !reach.opens(p, from) && !through(p, before));
}

/** Everybody but the asker who can open this place and not this thing: put there, it is open to them. Access can come from a record, so the folder's own list of who it is shared with does not say it. */
export const newReaders = (reach: Pick<SaveReach, "everyone" | "opens">, from: Thing, place: Thing, asker: string | undefined): string[] =>
  reach.everyone().filter((p) => p !== asker && reach.opens(p, place) && !reach.opens(p, from));

/** Everybody but the asker who can change what is in this place and can not change this thing now: moved there, they can. */
export const newChangers = (reach: Pick<MoveReach, "everyone" | "changes">, from: Thing, place: Thing, asker: string | undefined): string[] =>
  reach.everyone().filter((p) => p !== asker && reach.changes(p, place) && !reach.changes(p, from));

/** Brought back from the Trash into this folder: does a guest open any of it there, or anybody but the asker through a page? */
export function backShows(reach: Omit<SaveReach, "mailboxesOf" | "printed">, things: readonly Thing[], folder: string, asker: string | undefined): boolean {
  const places: Thing[] = [{ type: "folder", id: folder }, ...things.filter((x) => x.id !== folder)];
  const pages = new Map(places.filter((x) => x.type === "folder").flatMap((x) => reach.pagesOn(x.id)).map((x) => [x.id, x]));
  if ([...pages.values()].some(openOutside)) return true;
  const members = new Set(reach.members());
  const shown: Thing[] = [...pages.keys()].map((id) => ({ type: "site", id }));
  return reach.everyone().some((p) => p !== asker && (members.has(p) ? shown : [...shown, ...places]).some((x) => reach.opens(p, x)));
}

const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** The condition `files.save_widens`. With nothing to look it up in, or with something it cannot read, it holds. */
export function saveWidens(held: (seed: Seed) => boolean, reach: SaveReach | undefined): (input: unknown, seed: Seed) => boolean | Promise<boolean> {
  return (input, seed) => {
    if (!held(seed)) return false;
    const i = rec(input);
    const into = i.intoFolderId ?? i.folderId, inRecord = i.intoRecordId;
    // no folder named: it goes into the person's own folder
    if (into === undefined && inRecord === undefined) return false;
    const at: Thing | undefined = typeof into === "string" ? { type: "folder", id: into } : typeof inRecord === "string" ? { type: "record", id: inRecord } : undefined;
    if (!at || !reach) return true;
    if (seed.actingFor?.startsWith("usr_") && !reach.opens(seed.actingFor, at)) return false;
    // a page made from the folder, or from one above it, shows what is in it: who can open the page reads it too
    const pages = at.type === "folder" ? reach.pagesOn(at.id) : [];
    if (pages.some(openOutside)) return true;
    const places: Thing[] = [at, ...pages.map((x) => ({ type: "site", id: x.id }))];
    // the person it is done for has it already
    const readers = reach.everyone().filter((p) => p !== seed.actingFor && places.some((x) => reach.opens(p, x)));
    if (readers.length === 0) return false;
    if (i.recordingFileId !== undefined) {
      // a recording is in the company's own Zoom account: a member is no new reader, a guest is
      const members = new Set(reach.members());
      return readers.some((p) => !members.has(p));
    }
    if (i.messageId !== undefined) {
      const boxes = typeof i.messageId === "string" ? reach.mailboxesOf(i.messageId) : undefined;
      return boxes === undefined || readers.some((p) => !boxes.some((id) => reach.opens(p, { type: "mailbox", id })));
    }
    const from: Thing[] = [];
    for (const id of [i.fileId, i.templateFileId]) if (typeof id === "string") from.push({ type: "file", id });
    if (from.length === 0) return true;
    // a template filled from a record says what the record says
    if (typeof i.recordId === "string") from.push({ type: "record", id: i.recordId });
    if (readers.some((p) => from.some((x) => !reach.opens(p, x)))) return true;
    if (i.templateFileId === undefined) return false;
    // A record somebody may open can still hide a field from them, or lead to a record they may not open. So the document is previewed as each new reader: it may print nothing they do not get themselves.
    const { templateFileId, recordId, values, mapping, signingDate } = i;
    const ask = Object.fromEntries(Object.entries({ templateFileId, recordId, values, mapping, signingDate }).filter(([, v]) => v !== undefined));
    return reach.printed(ask, [seed.actingFor, ...readers]).then(([own, ...theirs]) => own === undefined || theirs.some((x) => x !== own));
  };
}

/**
 * The condition `documents.make_widens`: a document for a record names neither the folder nor the template file, so both are looked up as the person it is done for, and then it is the same question. It is asked
 * here because the fill inside can only be refused, never asked about. A name or record that is not there asks nothing: making the document says so itself, and the fill inside is still judged on its own.
 */
export function makeWidens(
  saves: (input: unknown, seed: Seed) => boolean | Promise<boolean>,
  callAs: ((cap: string, input: unknown, person: string) => Promise<unknown>) | undefined,
): (input: unknown, seed: Seed) => Promise<boolean> {
  return async (input, seed) => {
    if (seed.principal.kind === "person") return false;
    const i = rec(input), person = seed.actingFor;
    // nothing to look it up in: a place that can not be read holds
    if (!callAs || person === undefined) return saves({ intoFolderId: 0 }, seed);
    const wanted = String(i.template ?? "").trim();
    const templates = async (name?: string): Promise<NamedTemplate[]> =>
      (rec(await callAs("documents.templates.list", name === undefined ? {} : { name }, person)).templates as NamedTemplate[] | undefined) ?? [];
    const near = /^fil_[A-Za-z0-9]+$/.test(wanted) ? [{ fileId: wanted }] : (await templatesNamed(wanted, templates)).near;
    if (near.length !== 1) return false;
    const folder = rec(await callAs("projects.files_folder", { recordId: i.recordId, create: false }, person)).folderId;
    // a record with no folder yet gets one that whoever opens the record can open
    const into = typeof folder === "string" ? { intoFolderId: folder } : { intoRecordId: i.recordId };
    return saves({ templateFileId: near[0]!.fileId, recordId: i.recordId, values: i.values, signingDate: i.signingDate, ...into }, seed);
  };
}
