// The rules of the Forms window that need no screen.
import type { Asked, Published } from "./queries.ts";

/** Answers a public page cannot give: computed ones, ones that need a list of choices or a file folder set up first (neither is made here), and ones only the Space fills in. */
const NOT_ASKABLE = new Set(["relation", "person", "file", "files", "rollup", "formula", "lookup", "autonumber", "created_time", "created_by", "modified_time", "modified_by", "button", "sealed", "signature", "ai"]);
export const askable = (type: string): boolean => !NOT_ASKABLE.has(type);

export const askedFields = (fields: readonly Asked[]): Set<string> => new Set(fields.filter((f) => f.mode === "ask").map((f) => f.field));

export const sameAsks = (before: readonly Asked[], asked: ReadonlySet<string>): boolean => {
  const had = askedFields(before);
  return had.size === asked.size && [...had].every((f) => asked.has(f));
};

/** The whole list the Space keeps (a save replaces it): what this window does not edit stays as it was. */
export const fieldsToSend = (before: readonly Asked[], asked: ReadonlySet<string>): Asked[] => {
  const kept: Asked[] = [];
  for (const f of before) {
    if (asked.has(f.field)) kept.push(f.mode === "ask" ? f : { ...f, mode: "ask" });
    else if (f.mode !== "ask") kept.push(f);
  }
  const had = new Set(before.map((f) => f.field));
  return [...kept, ...[...asked].filter((f) => !had.has(f)).map((f): Asked => ({ field: f, mode: "ask" }))];
};

/** The task a write is waiting on, when the answer is "waiting for a yes". */
export const heldTask = (out: unknown): string | null => {
  const o = out as { status?: unknown; taskId?: unknown } | null | undefined;
  return o?.status === "held" && typeof o.taskId === "string" ? o.taskId : null;
};

/** The link and the code as someone on another computer can use them; null when the Space has no address for them. */
export const wholeLink = (got: Published, origin: string): { link: string; embed: string } | null => {
  if (!got.url.startsWith("/")) return { link: got.url, embed: got.embed };
  if (!origin) return null;
  const link = origin + got.url;
  return { link, embed: got.embed.replace(`src="${got.url}"`, () => `src="${link}"`) };
};

export const matching = <T extends { name: string; type: string }>(rows: readonly T[], words: string): T[] => {
  const q = words.trim().toLowerCase();
  return q ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.type.toLowerCase().includes(q)) : [...rows];
};
