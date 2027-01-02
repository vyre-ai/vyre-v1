// Every piece of data the view surface reads and every action it takes, as typed names.
import type { Q } from "../library/queries.ts";
import type { SignQueries } from "../sign/calls.ts";
import type { CanvasKit, CanvasPage, LivePage, Version, ViewFile } from "./types.ts";

export type Queries = SignQueries & {
  // the file viewer
  "file.get": Q<{ id: string }, ViewFile | null>;
  // a file the page can not show: the provider's address for it, and its bytes to save
  "file.link": Q<{ id: string }, { url: string; app: string } | null>;
  "file.bytes": Q<{ id: string; offset?: number; length?: number }, { base64?: string; mime?: string; size?: number } | null>;
  "file.versions": Q<{ id: string }, Version[] | null>;
  "file.accept": Q<{ file: string; n: number }, { ok: true }>;
  "file.leave": Q<{ file: string; n: number }, { ok: true }>;
  "file.undo": Q<{ file: string; n: number }, { ok: true }>;
  // typing in a Google file goes to Google: a Doc's line, a Sheet's cell
  "file.gline": Q<{ file: string; find: string; replace: string; key: string }, { replaced?: number }>;
  "file.gcell": Q<{ file: string; range: string; value: string; key: string }, { ok: true }>;
  "file.restore": Q<{ file: string; version: number; vid?: string }, { ok: true }>;
  "file.say": Q<{ file: string; name: string; text: string; marked?: string; by?: string; key: string }, { agentId: string; name: string; thread: string; seq?: number }>;
  // what the asked agent said after our message
  "file.answer": Q<{ thread: string; seq: number }, { answer?: string; failed?: true }>;
  // new words for a file, from the version that was read
  "file.write": Q<{ file: string; text?: string; content?: { base64: string } | { blobId: string }; base: number }, { ok: true }>;
  // an agent's own instructions: checked first, and a warning is taken only when asked for
  "file.save": Q<{ file: string; text: string; base: number; acceptWarnings?: boolean }, { ok: true }>;
  "file.rename": Q<{ file: string; name: string }, { ok: true }>;
  "file.move": Q<{ file: string; to: string }, { ok: true }>;
  // a page an agent published, running
  "page.open": Q<{ id: string }, LivePage | null>;
  "page.changed": Q<{ id: string }, { updatedAt?: number; gone?: boolean } | null>;
  // the canvas: a project's page composed from a kit of blocks
  "canvas.page": Q<{ id: string }, CanvasPage | null>;
  "canvas.kit": Q<Record<string, never>, CanvasKit>;
  "canvas.save": Q<{ id: string; who: string; blocks: { id: string; w: number }[]; did: string }, { ok: true }>;
  "canvas.decision": Q<{ id: string; choice: string }, { ok: true }>;
  "canvas.start": Q<{ id: string }, { ok: true }>;
  "canvas.make": Q<{ id: string }, { ok: true }>;
};
export type QueryName = keyof Queries;
