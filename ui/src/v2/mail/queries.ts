// Every piece of data the Mail surface reads and every action it takes, as typed names. The surface calls nothing else (surface rule 5).
// Mail, Texts and Today are one module: three screens (and the Waiting list that gathers what needs the person from all three).

/** One message in a thread. `html` is the server's sanitised HTML; the surface only ever draws it inside a sandboxed frame. */
export interface Msg {
  from: string;
  /** a message an agent wrote (drawn with the agent's face and the word Mira) */
  agent?: boolean;
  /** the person's own message */
  me?: boolean;
  t: string;
  txt: string;
  by?: "mail" | "text";
  /** a text a rule stopped; it was not sent */
  held?: boolean;
  html?: string;
  /** the message's id, to ask for its pictures */
  id?: string;
  /** the names of the files on it */
  files?: string[];
  /** how many remote pictures the server held back from `html` */
  imagesHeld?: number;
}

/** Who a drafted mail is from and goes to, and what hangs on it: all of it is shown before Send. */
export interface Head { from?: string; to: string[]; cc: string[]; bcc: string[]; files: string[] }

/** Something that needs the person: a mail or a text with a drafted reply, a stuck send, or a held text. */
export interface Need {
  id: string;
  who: string;
  org: string;
  subj: string;
  wait: string;
  sum: string;
  why: string;
  thread: Msg[];
  /** the agent's drafted reply (empty for a stuck or held row) */
  draft: string;
  project?: string;
  amber?: boolean;
  /** a reply that did not send: the address that failed and the one the agent found */
  stuck?: { bad: string; found: string };
  /** a text a rule stopped: the rule, in words, and who asked */
  held?: { rule: string; because: string };
  /** present on texts: the channel the draft goes out on */
  chan?: "text" | "mail";
  /** what a send of this row needs and the surface never reads: the mailbox or number, the person, the address and the draft */
  send?: { mailboxId?: string; numberId?: string; contactId?: string; address?: string; replyTo?: string; draftId?: string; /** the files on the draft, handed back with Send */ fileIds?: string[]; /** the server's mark of what was read: Send hands it back, and a draft that changed since is not sent */ stamp?: string; /** everything that goes out with the words */ head?: Head };
}

export interface Answered {
  id: string;
  who: string;
  org: string;
  subj: string;
  said: string;
  when: string;
  q: string;
  r: string;
}

export interface Filed {
  id: string;
  who: string;
  subj: string;
  kind: string;
}

export interface RuleChoice {
  id: string;
  label: string;
  /** what this choice would have done to today's mail */
  effect: string;
}

export interface Rules {
  topics: { options: { id: string; label: string }[]; value: string[] };
  contracts: { options: RuleChoice[]; value: string };
  refunds: { options: RuleChoice[]; value: string };
  name: { options: RuleChoice[]; value: string };
  attach: { options: RuleChoice[]; value: string };
  news: { options: RuleChoice[]; value: string };
  custom: string[];
}

/** A conversation by mail that waits for nothing: it is listed so it can be seen and opened. */
export interface Letter {
  id: string;
  who: string;
  org: string;
  subj: string;
  wait: string;
  unread: boolean;
}

/** One letter by its own id: where a press on a search result leads. */
export interface FoundLetter {
  subj: string;
  /** the whole thread, oldest first */
  msgs: Msg[];
}

export interface MailOverview {
  /** the agent that works this mail, when the product says which; absent: the screens say "Your agent" */
  agent?: { id: string; name: string };
  /** the product could not count what the agent answered or filed: only what needs the person is shown, with no counts of the rest */
  partial?: boolean;
  needs: Need[];
  /** every other conversation by mail, newest first */
  letters?: Letter[];
  /** there are older ones: what to ask for them with */
  older?: string;
  answered: Answered[];
  filed: Filed[];
  rules: Rules;
  /** the address a mail goes out from, for the line under a draft */
  from: string;
}

export interface TextsOverview {
  agent?: { id: string; name: string };
  partial?: boolean;
  needs: Need[];
  answered: Answered[];
  filed: Filed[];
  numbers: { id: string; number: string; label: string; effect: string }[];
  number: string;
}

export interface DayEvent {
  id: string;
  time: string;
  min: number;
  txt: string;
  note?: string;
  done?: boolean;
  project?: string;
}

export interface Arranged {
  id: string;
  what: string;
  why: string;
  undo?: boolean;
}

export interface DayAsk {
  id: string;
  who: string;
  org: string;
  wait: string;
  q: string;
  det: string;
  why: string;
  /** when the call moves to, as the server wants it ("Thu 18 Dec 14:00"), and the short forms for the lines */
  when: string;
  to: string;
  from: string;
}

export interface DayOverview {
  events: DayEvent[];
  arranged: Arranged[];
  ask: DayAsk | null;
  /** minutes since midnight, for "Next:" */
  nowMin: number;
}

export interface Person {
  id: string;
  name: string;
  role: string;
  deal: string;
  mail: [string, string][];
  texts: [string, string][];
  calls: [string, string][];
  /** notes agents kept: [agent id, text] */
  notes: [string, string][];
}

export interface Draft {
  /** written by the person in the empty card, not drafted by an agent */
  hand?: boolean;
  to: string;
  addr: string;
  subj: string;
  body: string;
  text?: boolean;
}

export interface Found {
  id: string;
  who: string;
  org: string;
  subj: string;
  when: string;
  why: string;
  has?: string;
  ex?: string;
}

/** What the server says about a send. `held` is the gate: the send was stopped for approval and nothing went out. */
export interface SendResult {
  status: "sent" | "queued" | "held" | "suppressed";
  /** the server's words, shown as they are */
  note?: string;
  /** true when the surface may offer Undo for ten seconds */
  undoable?: boolean;
  /** the id of the held draft, so the person can find it */
  taskId?: string;
  /** the message, so a send that has not left yet can be taken back */
  messageId?: string;
  /** when a queued message leaves (ms): Undo is offered until then, and the line says it is on its way, not sent */
  holdUntil?: number;
}

/** What every send carries: who and what, and the row's own send details, and a key so a send made twice is made once. */
export interface SendIn { id: string; to: string; subject?: string; body: string; channel: "mail" | "text"; from?: string; address?: string; resend?: boolean; send?: Need["send"]; key: string }

export type Queries = {
  "mail.overview": { in: undefined; out: MailOverview };
  "texts.overview": { in: undefined; out: TextsOverview };
  "day.overview": { in: { now: number }; out: DayOverview };
  "person.get": { in: { id: string }; out: Person | null };
  /** one conversation's letters, oldest first */
  "mail.one": { in: { id: string }; out: FoundLetter };
  "mail.conversation": { in: { id: string }; out: FoundLetter | null };
  "mail.letters": { in: { id: string }; out: Msg[] };
  "mail.older": { in: { cursor: string }; out: { letters: Letter[]; older?: string } };
  "mail.compose": { in: { text: string; channel: "mail" | "text" }; out: Draft };
  /** the mailbox a hand-written mail leaves from: the person's own, or null when none is connected */
  "mail.mine": { in: Record<string, never>; out: { mailboxId: string } | null };
  "mail.find": { in: { q: string; channel: "mail" | "text" }; out: Found[] };
  /** the same message again with its held pictures allowed, after the person pressed Show pictures */
  "mail.images": { in: { id: string }; out: { html: string } | null };
  "mail.reword": { in: { text: string; ask: string }; out: { text: string } };
  "mail.send": { in: SendIn; out: SendResult };
  /** what became of a message that waited to leave */
  "mail.state": { in: { messageId: string }; out: { status: string } };
  "text.send": { in: SendIn; out: SendResult };
  "mail.withdraw": { in: { id: string; taskId: string }; out: { ok: boolean } };
  "mail.discard": { in: { id: string; send?: Need["send"] }; out: { ok: boolean } };
  /** the person has seen this conversation */
  "mail.read": { in: { id: string }; out: { ok: true } };
  "day.add": { in: { id: string; time: string; title: string }; out: { ok: boolean } };
  "mail.undo": { in: { id: string; messageId?: string; leave?: boolean }; out: { ok: boolean } };
  "mail.heart": { in: { id: string; on: boolean }; out: { ok: boolean } };
  "mail.rule": { in: { key: string; value: unknown } | { id: string; why: string; from: "not-like-this" }; out: { ok: boolean } };
  "day.answer": { in: { what: "move" | "keep" | "say" | "event"; id: string; to?: string; when?: string; body?: string; time?: string; title?: string }; out: SendResult };
  "day.undo": { in: { id: string }; out: { ok: boolean } };
  "day.find": { in: { text: string }; out: { time: string; min: number; line: string; note: string } };
};
