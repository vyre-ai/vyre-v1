// A person who presses Send on a saved draft has read a card. The request says what that card showed. Anything that would leave and is not in it was not read, so nothing goes, whichever card or screen asked.
import { hasWords, wordsOf } from "../../../lib/clean-mail.ts";
import type { Party } from "../projections.ts";

export interface Shown {
  to?: unknown;
  cc?: unknown;
  bcc?: unknown;
  subject?: unknown;
  text?: unknown;
  html?: unknown;
  attachments?: unknown;
}

export interface Leaving {
  to: Party[];
  cc: Party[];
  bcc: Party[];
  subject: string;
  text: string | undefined;
  html: string | undefined;
  files: string[];
}

const address = (v: unknown): string => (typeof v === "string" ? v.trim().toLowerCase() : "");
const addressesIn = (list: unknown): Set<string> =>
  new Set((Array.isArray(list) ? list : []).map((p) => address((p as { address?: unknown } | null)?.address)));
const words = (v: unknown): string => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "");

/** What would leave that the request does not name, in words for the person. Empty: all of it was shown. */
export function notShown(asked: Shown, leaving: Leaving): string[] {
  const missing: string[] = [];
  const lines = [
    ["to", "a recipient"],
    ["cc", "a copy to"],
    ["bcc", "a hidden copy to"],
  ] as const;
  for (const [line, name] of lines) {
    const seen = addressesIn(asked[line]);
    for (const p of leaving[line]) if (!seen.has(address(p.address))) missing.push(`${name} ${p.address}`);
  }
  if (words(asked.subject) !== words(leaving.subject)) missing.push("another subject");
  const textSeen = typeof asked.text === "string" && words(asked.text) === words(leaving.text);
  const htmlSeen = typeof asked.html === "string" && asked.html === leaving.html;
  if (!textSeen && !htmlSeen) missing.push("other words");
  const files = new Set(Array.isArray(asked.attachments) ? asked.attachments : []);
  const unseen = leaving.files.filter((f) => !files.has(f)).length;
  if (unseen > 0) missing.push(unseen === 1 ? "a file" : `${unseen} files`);
  return missing;
}

/** Why this Send is refused, or null when it may go. */
export function refusedSend(asked: Shown, leaving: Leaving): string | null {
  if (!hasWords(words(leaving.text)) && !hasWords(wordsOf(words(leaving.html))) && leaving.files.length === 0)
    return "There is nothing in this draft to send.";
  const missing = notShown(asked, leaving);
  if (missing.length === 0) return null;
  return `Not sent. This mail also has what was not shown here: ${missing.join(", ")}. Open the mail, check it and send it from there.`;
}
