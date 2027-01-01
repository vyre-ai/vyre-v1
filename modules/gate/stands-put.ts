// A file put on a person's own computer: the card shows its words, so a yes is to words they have seen. An agent can write the file itself, and the name says nothing about what is in it.
import { redact } from "../../lib/secret-scrub.ts";
import { visibleWords } from "../../lib/visible-text.ts";
import type { GateCtx } from "./projections.ts";

/** The longest words a card carries whole. Part of a file is not shown: the part left out is the one that matters. */
const SHOWN = 1200;
const NOT_SHOWN = "Vyre can not show all of what is in this file here. Open it in Files before you allow it.";

/** null when the file could not be read at all. */
export async function putWords(ctx: GateCtx, fileId: string): Promise<string | null> {
  const got = (await ctx.call?.("files.read", { fileId, as: "base64" }).catch(() => null)) as { base64?: string; truncated?: boolean } | null;
  if (typeof got?.base64 !== "string") return null;
  if (got.truncated) return NOT_SHOWN;
  let words: string;
  try {
    words = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(got.base64, "base64"));
  } catch {
    return NOT_SHOWN;
  }
  // a key in it is not copied onto a card, and what is left would not be the file
  if (words.length > SHOWN || words.includes("\0") || redact(words).text !== words) return NOT_SHOWN;
  return words === "" ? "The file is empty." : `It says:\n${visibleWords(words)}`;
}
