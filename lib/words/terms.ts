// One name for each thing (owner, 29 Dec 2026): the word a person reads and the word the code uses, in one table. Every button the server, a page, a notice or a mail shows reads its word from here.
// `never` are the words that must not stand on a button for this thing. A verb that names the act itself ("Send", "Restart") is better than Allow, and its no is refusal("send").

export interface Term {
  /** the word on the screen */ readonly screen: string;
  /** the word in the code; a stored key of an older feature keeps its own name */ readonly code: string;
  readonly never: readonly string[];
}

const term = (screen: string, code: string, never: readonly string[] = []): Term => ({ screen, code, never });

export const TERMS = {
  /** yes and no to a request that names no act of its own */
  allow: term("Allow", "allow", ["Approve", "Accept", "Confirm"]),
  deny: term("Don't allow", "deny", ["Deny", "Reject", "Decline", "Refuse"]),
  /** yes and no to a plan */
  planYes: term("Go ahead", "allow", ["Approve", "Accept"]),
  planNo: term("Change it", "deny", ["Reject", "Not like this"]),
  /** yes and no to finished work */
  workYes: term("Looks good", "allow", ["Approve", "Accept"]),
  workNo: term("Change it", "deny", ["Send back", "Reject"]),
  /** a thing only a person can do, which an agent waits for */
  helpYes: term("Done, continue", "allow"),
  helpNo: term("Can't do this", "deny"),
  /** an agent that stopped before its work was finished: wake it, or let it be */
  startAgain: term("Start again", "allow"),
  leave: term("Leave it", "deny"),
  /** an offer or a notice that can wait and loses nothing */
  later: term("Not now", "later", ["Dismiss"]),
  retry: term("Try again", "retry", ["Retry"]),
  /** gone for everyone */
  delete: term("Delete", "delete", ["Trash"]),
  /** out of this place, the thing itself stays */
  remove: term("Remove", "remove"),
  /** end work that runs */
  stop: term("Stop", "stop"),
  /** leave before anything happened */
  cancel: term("Cancel", "cancel"),
  /** put a view away */
  close: term("Close", "close", ["Dismiss"]),
  chat: term("Chat", "thread"),
  needsYou: term("Needs you", "ask"),
} as const satisfies Readonly<Record<string, Term>>;

/** The no beside a button that names its own act: refusal("send") is "Don't send". */
export const refusal = (verb: string): string => `Don't ${verb}`;

const plain = (word: string): string => word.trim().toLowerCase().replace(/\u2019/g, "'");
const YES: ReadonlySet<string> = new Set([plain(TERMS.allow.screen)]);
/** "Deny" was on this button until 29 Dec 2026: a notice already on a phone, or in the list, still says it. */
const NO: ReadonlySet<string> = new Set([plain(TERMS.deny.screen), "deny"]);

/** What a pressed Allow or Don't allow means, whichever of its words the button had. Every other word means nothing here. */
export function decisionOf(word: string): "allow" | "deny" | undefined {
  const w = plain(word);
  return YES.has(w) ? "allow" : NO.has(w) ? "deny" : undefined;
}

const CODE: ReadonlyMap<string, string> = new Map(Object.values(TERMS).map((t) => [t.screen, t.code]));
/** The code word of a button word, for a key that must stay the same when the word on the screen changes. */
export const codeOf = (screen: string): string | undefined => CODE.get(screen);
