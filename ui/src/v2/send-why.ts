// Why a message did not send, in plain words. The computer chat and the phone both say it the same way: one of the reasons a person can act on, never a code or machine talk.
import { ERROR_WORDS, looksLikeCode, plainSentence } from "../../../lib/words/errors.ts";
import { withStep } from "../../../lib/words/next-step.ts";

/** Said when nothing more is known: the words stay in the box and can be tried again. */
export const NOT_SENT = "Didn’t send.";

/** Said while a message waits for the line to come back, to go out by itself. */
export const WAITING_LINE = "No connection. It sends by itself when you are back.";
/** Said when a message waited too long for the line to come back: it is in the box again. */
export const BACK_OLD = "The line was away too long, so this came back to the box. Press Send if you still mean it.";
/** Said when a yes waited for the line to come back: it is in the box again, to be looked at before sending. */
export const BACK_GOAHEAD = "The line is back. Check this before sending, then press Send.";

const NET_TALK = /fetch failed|Failed to fetch|NetworkError|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|Network request failed/i;

/** True when the send failed only because there was no line to the server. */
export function noLine(e: unknown): boolean {
  const x = (e ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof x.code === "string" ? x.code : "";
  if (code) return code === "network" || code.startsWith("network.") || code === "provider.network";
  return NET_TALK.test(typeof x.message === "string" ? x.message : "");
}

const words = (code: string): string | undefined => {
  const w = ERROR_WORDS[code];
  return w ? `${w.what} ${w.next}` : undefined;
};

/** The reason a send did not go through, in one plain line. The five reasons a person can act on come first; a plain sentence from the server stands when no code says otherwise. */
export function notSentReason(e: unknown, fallback = NOT_SENT): string {
  return withStep(reasonOf(e, fallback), e);
}

function reasonOf(e: unknown, fallback: string): string {
  const x = (e ?? {}) as { code?: unknown; sentence?: unknown; message?: unknown };
  const code = typeof x.code === "string" ? x.code : "";
  const sentence = typeof x.sentence === "string" ? x.sentence.trim() : "";
  const message = typeof x.message === "string" ? x.message : "";
  // signed out
  if (code.startsWith("auth.")) return words(code) ?? words("auth.unauthenticated") ?? fallback;
  // not allowed here
  if (code.startsWith("permission.")) return words(code) ?? words("permission.no_grant") ?? fallback;
  // too long for one message, or more than the model can read at once
  if (code === "validation.too_large" || code === "provider.context_too_long" || /too[_-]?(?:large|long)/i.test(code)) return words(code) ?? words("validation.too_large") ?? fallback;
  // a slow server or call that stopped is not a connection problem
  if (code.startsWith("timeout.")) return words(code) ?? words("timeout.deadline") ?? fallback;
  // no connection, or Vyre could not be reached
  if (code && noLine(e)) return NOT_SENT;
  // something went wrong at our side
  if (code.startsWith("internal.") || code.startsWith("provider.")) return words(code) ?? words("internal.unexpected") ?? fallback;
  if (sentence && !looksLikeCode(sentence)) return plainSentence(sentence);
  if (!code && noLine(e)) return NOT_SENT;
  if (code) return words(code) ?? fallback;
  return fallback;
}

/** A message with files that did not go. Only a reason the person can act on is said; anything else is the short line, beside Try again. */
export function filesNotSent(e: unknown): string {
  const x = (e ?? {}) as { code?: unknown; sentence?: unknown; message?: unknown };
  const code = typeof x.code === "string" ? x.code : "";
  if (/^(?:auth|permission)\.|too_?large|context_too_long/.test(code)) return notSentReason(e);
  const said = String(x.sentence ?? x.message ?? "");
  return /over the size limit|over 2 GB/i.test(said) ? said.replace(/\.?$/, ".") : NOT_SENT;
}
