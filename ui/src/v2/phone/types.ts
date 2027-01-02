// The shapes of the phone. One surface, several screens; the Home cards come first.
import type { Replies } from '../room/replies.ts';
import type { KeptFact, Ran, Worked } from '../room/queries.ts';
import type { Kept, Span } from '../room/kept-read.ts';
import type { CosNote } from '../room/cos-note.ts';
import type { AskMessage } from '../room/card.ts';
import type { JobMessage } from '../room/job.ts';
import type { BriefMessage } from '../room/job-brief.ts';
import type { OldWords } from '../room/old-words.ts';
import type { Hello, Made } from '../begin.ts';

import type { Need } from '../mail/queries.ts';

/** A question waiting for the person: the amber line on a card. */
import type { Absent } from '../room/absent.ts';
import type { FileLine, Project } from "../shell/types.ts";
export interface Ask {
  id: string;
  q: string;
  /** Said first, in amber, when the ask cannot wait: "Urgent". The reason follows the question; true when nobody recorded one. */
  urgent?: string | true;
  /** A goal that waits for its Start: its id. */
  start?: string;
  /** A goal that missed its date: its id. */
  missed?: string;
  /** What that Start also allows, as a sentence. */
  allows?: string;
}

/** One project as a card on Home: the outcome, its trajectory and one word, what is happening, the question if one waits, the money if any was spent. */
export interface Card {
  id: string;
  /** Nobody has started it yet. */
  draft?: boolean;
  /** Its date passed before it was done. */
  missed?: boolean;
  /** The goal, as the title. */
  n: string;
  /** The outcome: a number with its line, or a word. */
  num: string;
  of: string;
  /** One word for how it stands. */
  st: string;
  /** The project the figure is read from by the tile's rule (stages, days), so the phone and the tile say the same. */
  facts?: Project;
  /** Trajectory as a thin line. */
  series?: number[];
  /** A project that moves by steps draws them instead of a line. */
  steps?: string[];
  stepAt?: number;
  /** A project with no measure yet says so in words. */
  word?: boolean;
  /** One sentence of what is happening now. */
  now: string;
  ask?: Ask;
  /** The project the goal belongs to, when a waiting question names that and not the goal. */
  projectId?: string;
  /** Real money spent, shown only when above zero: "$212 of $600" or "$41". */
  spend?: string;
}

/** One line above the cards about what stops the agents; `to` is where its press leads when that is not Settings. */
export interface LicenseLine { text: string; press: boolean; to?: 'ai' }

export interface Home {
  /** Archived projects, under the cards. */
  gone?: { id: string; title: string }[];
  goneOpen?: boolean;
  /** Asks set aside, under the cards, and whether that line is open. */
  aside?: { id: string; title: string }[];
  asideOpen?: boolean;
  /** The card slid to show Archive. */
  swiped?: string;
  space: string;
  /** Questions waiting for the person across every project; the inbox icon shows it in amber, nothing at zero. */
  needs: number;
  /** Set by a live Space: the cards and the count do not carry the waiting questions, which are filled in from the ask list. */
  asksApart?: true;
  /** Messages waiting (mail, texts); nothing at zero. */
  messages: number;
  /** The count is of new chat messages: pressing it opens Chats, and Mail stays in the short list. */
  chats?: true;
  /** The newest file an agent was asked about, while there is something to say about it. */
  file?: FileLine;
  /** the ideas card, already drawn (shell/ideas.ts) */
  ideas?: string;
  /** the question above the box */
  asked?: string;
  /** What Home says about the license: with a press for whoever can enter the code. */
  license?: LicenseLine;
  /** Greets a person who has made no agent yet, with their own words. */
  hello?: Hello;
  /** The agents somebody made. */
  made?: Omit<Made, 'face'>[];
  /** "14:20" while the person is away: one grey line. */
  awaySince?: string;
  /** Needs-you first, then the rest. */
  cards: Card[];
  /** While away: what needs the person, what was done meanwhile (each with Undo), what changed. Gone once read. */
  catchup?: CatchUp;
  /** The composer's words. */
  placeholder: string;
}

/** One thread of a project, as a row. */
export interface ThreadRow {
  /** the Space hides confidential information from the AI and this chat was turned off */
  hidingOff?: true;
  /** put away by this person: it is listed under "Archived" at the foot of the list */
  archived?: true | undefined;
  /** it has messages this person has not read */
  unread?: true;
  /** a thread under a message: it goes with its chat, so its row has no Archive */
  fixed?: true | undefined;
  /** the project's main chat, which is not archived from a row */
  main?: true;
  id: string;
  n: string;
  /** Who is in it: agents and people. */
  who: string[];
  /** The people in a chat that has no agent in it. */
  people?: string[];
  /** One grey line: where it stands. */
  line: string;
  /** When it last moved. */
  at: string;
  st: 'needsYou' | 'active' | 'done' | string;
  /** Who leads it, when the log names one. */
  lead?: string;
  /** The question, when one waits on the person. */
  q: string;
  asks: string[];
  live: [string, string] | null;
  only: string[] | null;
  /** Said first in amber when the question cannot wait: "window closes 17:00"; true when nobody recorded why. */
  urgent?: string | true;
  /** The imported conversation this chat went on from, when it came from another tool. */
  oldChat?: string;
}
export interface Threads {
  project: { id: string; n: string };
  threads: ThreadRow[];
  /** Only the newest are listed. */
  more?: boolean;
  /** The one thread that needs the person, when exactly one does: the project opens straight into it. */
  straightTo?: string;
  /** There is no such project here. */
  /** the project that has no goal yet and that you may give one */
  addGoal?: string;
  missing?: true;
  /** These are one agent's threads: its code, and your one chat with it. */
  agent?: string;
  main?: string;
  /** Its goal, when it has one: the name at the top opens it. */
  goal?: string;
}

export type Msg =
  | { k: 'day'; t: string }
  | { k: 'm'; id?: string; calls?: string[]; by: string; /** the person whose automation sent it, when an agent wrote the words */ sentFor?: string; /** the model got it with a password taken out */ passwordHidden?: boolean; modelSaw?: string; at: string; /** when it was said, in ms: the line beside the name is written from it */ ts?: number; t: string; /** what was sent with it */ files?: { name: string; meta: string; id?: string; src?: string }[]; /** the drafted goal it is about */ goal?: string; /** the answers in the thread under it */ replies?: Replies; /** how long it took and what it did */ work?: Worked; /** when its agent saved something to memory (../room/kept-read.ts) */ saved?: Span; /** said by the Chief of Staff by itself: why, where from */ cos?: CosNote }
  | { k: 'since'; t: string }
  /** The words of a chat from another tool, where it goes on in Vyre; `t` is all of it, as written. */
  | { k: 'old'; id: string; by: string; t: string; old: OldWords }
  | { k: 'settled'; by: string; t: string; m: string; body: string[] }
  | { k: 'fresh'; id?: string; name?: string }
  | { k: 'note'; t: string; /** the one fact it says was saved to memory */ noted?: KeptFact; /** done under this person's rule (../room/ran.ts) */ ran?: Ran; to?: string; id?: string; wait?: { key: string; label: string }; open?: { kind: string; id: string; title?: string }; for?: string; ts?: number }
  /** A request the chat waits on: the card is the chat's own (room/card.ts). */
  | { k: 'ask'; ask: AskMessage }
  | { k: 'job'; job: JobMessage }
  /** The job an automation gave an agent: the card is the chat's own (room/job-brief.ts). */
  | { k: 'brief'; brief: BriefMessage }
  | { k: 'fail'; by?: string; t: string; why?: string; turn?: string; ai?: true; signIn?: string; ways?: { key: string; label: string; turn: string; steps?: string }[]; fix?: string; ask?: string; askName?: string }
  | { k: 'pass'; from: string; to: string; why: string }
  | { k: 'subs'; by: string; n: number; t: string; m: string };

export interface Thread {
  project: { id: string; n: string };
  thread: ThreadRow;
  messages: Msg[];
  /** This chat is one agent's: its own chat, or with `back`, a thread beside it. */
  of?: { agent: string; back?: string };
  /** there is more before these: where to read back from (phone.older) */
  older?: number | undefined;
  /** Your message that called an agent who is not in this chat (../room/absent.ts). */
  absent?: Absent | null;
  /** In a project chat no agent leads: the person's own agent, who answers there; null when they have none, absent until it is read. */
  mine?: { name: string } | null;
  /** In a project chat that is older than the project's lead: that lead, who comes in and answers (./answers.ts). */
  comes?: string;
  /** Its goal is paused: nobody answers. */
  paused?: boolean;
  /** What its messages saved to memory (../room/kept-read.ts). */
  kept?: Kept;
  /** The goals of this chat that are still a draft (../start.ts). */
  drafts?: Record<string, string[] | false>;
  /** The question pinned above the composer when this thread needs the person. */
  ask?: Ask;
}

/** One thing waiting for the person, in full: what it is, what it would do, the choices, and why it reached them. */
export interface AskFull {
  id: string;
  /** A stopped agent's card: the chat it was working in, and when it stopped (ms). */
  see?: string;
  stoppedAt?: number;
  /** What Start also allows, as a sentence. */
  allows?: string;
  /** What Start will begin, step by step. */
  plan?: string[];
  /** evS is a plan, one step a line. */
  steps?: true;
  /** The name of `by`, when the faces do not know it. */
  byName?: string;
  /** The task kind: "work" is a hand-in (phone.decide); the others are held acts and requests (phone.approve). */
  kind?: string;
  /** Which choice says no: pressing the button with it chosen refuses, with a reason. */
  no?: number;
  /** The one answer there is, with nothing to refuse: the server's word for it (tasks.act) and the button's label. */
  only?: { key: string; label: string };
  /** It must be read whole before a yes: the one button opens where it can be read, and nothing is answered from this card. */
  open?: { kind: 'chat' | 'project' | 'link' | 'loop'; id: string };
  /** Whether the person can answer in their own words: "only" is a question with no choices, "none" has no way to send words. */
  reply?: 'only' | 'none';
  /** A warning can be put away from its card without being opened. */
  later?: string;
  by: string;
  job: string;
  jobN: string;
  q: string;
  /** "window closes 17:00": said in amber right after "Urgent". */
  urgent?: string | true;
  evT?: string;
  evS: string;
  ev?: string;
  more: string[];
  reach: { self?: string; asked?: Array<{ who: string; t: string }>; wait?: string; cost?: string; rule?: string };
  /** An agent's own answers to its question, one key for each row of `ch`: none is picked for the person, and the picked one is the answer. */
  keys?: string[];
  /** Several people can answer it, so one of them cannot set it aside for all. */
  shared?: true;
  /** More than one of them can be picked. */
  multi?: boolean;
  /** Words written in the box are an answer too. */
  words?: boolean;
  /** [name, what it does, suggested]: the suggested choice is picked at first. */
  ch: Array<[string, string, (0 | 1)?]>;
  done: string;
  /** A goal that waits for its Start: its id. The one button starts it. */
  start?: string;
  /** A goal that missed its date: its id. It is given a new date, or closed (../missed.ts). */
  missed?: string;
}
export interface Asks {
  /** Every ask still waiting, in the order they should be read. */
  asks: AskFull[];
  /** How many there were at first, for "2 of 4". */
  total: number;
}

export interface Urgent {
  id: string;
  t: string;
  why: string;
  where: string;
  /** Can be approved or rejected from the lock screen; otherwise only opened. */
  decide: boolean;
}
/** The lock screen: one grouped notification while away, one ask as it comes otherwise. */
export interface Lock {
  date: string;
  time: string;
  away: boolean;
  since?: string;
  ask?: { id: string; q: string; urgent?: string | true };
  urgent: Urgent[];
  live?: string;
  /** Lines for things settled from here: "Approved: Send version 3". */
  settled: string[];
}

export interface CatchUp {
  /** The digest, so reading it can be marked seen. */
  id?: string;
  /** Urgent first, then by the cost of waiting; at most three. */
  needs: Array<{ id: string; t: string; urgent: boolean; l: string }>;
  more: number;
  done: Array<{ id: string; t: string; undone: boolean }>;
  changed: string[];
}

/** The account sheet: who you are, the spaces you can be in, and the switches that are yours. */
export interface Account {
  name: string;
  email: string;
  spaces: Array<{ id: string; n: string; current: boolean; here?: boolean; signIn?: boolean }>;
  /** Away is a state: only urgent things notify, and Home opens on the catch-up. */
  away: boolean; awaySince?: string | undefined;
}

/** A sentence is plain words and pressable words. A pressable word opens a part, opens its choices in place, opens a sub page, flips a switch or does one thing. */
export type Seg = string | { w: string; to?: string; choice?: string; sub?: string; toggle?: string; act?: string; am?: boolean };

export type Block =
  | { k: 'p'; segs: Seg[]; grey?: boolean; am?: boolean }
  | { k: 'h'; t: string }
  | { k: 'gauge'; pct: number }
  | { k: 'row'; n: string; l?: string; am?: string; sub: string };

export interface SettingsPart {
  title: string;
  blocks: Block[];
}
export interface Choice {
  title: string;
  options: Array<{ v: string; t?: string; s?: string }>;
  current: string;
}
/** The Settings page and everything under it, as data: sentences for the page, a sheet for each part, choices for each pressable word. */
export interface Settings {
  space: Seg[][];
  you: Seg[][];
  parts: Record<string, SettingsPart>;
  choices: Record<string, Choice>;
  subs: Record<string, SettingsPart>;
}

/** One message waiting for the person's say: what it is, what was drafted, and why it reached them. */
export interface MailNeed {
  id: string;
  who: string;
  org: string;
  subj: string;
  /** How long it has waited: "5 h". */
  wait: string;
  sum: string;
  why: string;
  /** Said in amber: this one did not send, or a rule held it. */
  amber?: boolean;
  /** The reply bounced; the draft is empty and a fixed address is offered. */
  stuck?: { bad: string; found: string };
  /** A rule of the person's stopped it before anything was drafted to send. */
  held?: { rule: string; because: string };
  /** The channel the reply goes out on, and what a send of this row needs. The screen reads only who gets it. */
  chan?: 'mail' | 'text';
  send?: Need['send'];
  thread: Array<{ from: string; t: string; txt: string; agent?: number }>;
  draft: string;
  /** Where the person left it: sent, or left for later. Undo is offered for a short while. */
  status?: 'sent' | 'left';
}
export interface MailAnswered {
  id: string;
  who: string;
  org: string;
  subj: string;
  said: string;
  when: string;
  q: string;
  r: string;
}
/** Mail or texts: the same page, the same words. */
export interface Mail {
  channel: 'mail' | 'texts';
  /** "38 arrived since yesterday": how many came, were answered by the lead, were filed. */
  arrived: number;
  answered: number;
  filed: number;
  needs: MailNeed[];
  answers: MailAnswered[];
  /** The name of the agent who works this mail; empty when the product has not said, and the screen then says "Your agent". */
  lead: string;
  /** Nothing counts what the agent answered or filed: only what needs the person is shown. */
  partial?: boolean;
  account: string;
}

/** One thing found by Find anything, and where it opens. */
export interface Found {
  /** The chat's id, on a row of the Chats screen that may be archived or brought back. */
  key?: string;
  /** A chat with something not read. */
  unread?: boolean;
  t: string;
  /** What kind of thing, in the person's words: Project, File, Table, App, Keys and logins, Automation. */
  r: string;
  open: { kind: string; id?: string; at?: string; find?: string };
  /** The talk before the one of now, a small line under its chat. */
  before?: true;
  /** A thread, listed under the agent's one chat. */
  under?: true;
  /** The one agent a chat is with: their face stands in front of the row. */
  face?: string;
}
export interface FindResult {
  /** The Chats screen's archived chats, listed at its foot. */
  archived?: Found[];
  q: string;
  /** Opened from "Chats": chats alone. */
  chats?: boolean;
  /** Something that could not be read, said under what could. */
  note?: string;
  /** How many things the index has not read yet; absent when it has caught up. */
  reading?: number;
  /** Results grouped by kind, the kinds in a fixed order; three of a kind when nothing was typed, eight when something was. */
  groups: Array<{ kind: string; items: Found[] }>;
}

/** A skill (steps an agent follows) or a connector (an app an agent learned, or an MCP server): one list, one page each. */
export interface KnowItem {
  id: string;
  k: 'skill' | 'connector';
  n: string;
  /** Draft, Testing, Active, Outdated or Archived. */
  st: string;
  by: string;
  line: string;
  /** Where a connector came from: "Learned by Mira" or "MCP server". */
  src?: string;
  steps?: string[];
  /** [name, what it does to the world: reads, changes, sends, spends] */
  tools?: Array<[string, string]>;
  more?: number;
  /** Tools switched off at first, by index. */
  offs?: number[];
  req: string[];
  /** Who may use it: me, people, project or everyone. */
  reach: string;
  use: string;
  /** [number, when, by, why] newest first. */
  ver: Array<[string, string, string, string]>;
  /** A suggested change, or a draft proposed by an agent: waits for Accept, Reject, Save, Edit or Dismiss. */
  review?: { kind: string; by: string; line: string; diff?: string };
  /** From a link outside Northwind: read first, allowed once or not. */
  outside?: boolean;
  says?: string;
}
export interface Knows {
  items: KnowItem[];
  /** What each reach reads as in a sentence. */
  reachWords: Record<string, string>;
}

/** A huddle: a voice conversation with a project's team, in the room. What is said lands in the chat; what it changes is written down and can be undone. */
export interface Huddle {
  project: { id: string; n: string };
  /** The person first, then the team. */
  people: string[];
  /** [who said it, what, the change it made or null] */
  lines: Array<[string, string, string | null]>;
  /** How many lines have been said so far. */
  said: number;
  muted: boolean;
  ended: boolean;
  changes: Array<{ text: string; undone: boolean }>;
  agenda: string[];
}
/** The call screen of a scheduled huddle. */
export interface Ring {
  project: { id: string; n: string };
  people: string[];
  agenda: string[];
  line: string;
}

/** Where the person's time went: the one place minutes are shown (L59). Money, when any was spent, is one total. */
export interface Usage {
  /** Minutes spent deciding, checking, reading and fixing, and minutes the person chose to spend inside projects. Absent when the product does not count them yet. */
  supervision?: number;
  deep?: number;
  /** "$386": real money only; absent when none was spent. */
  spent?: string;
  /** The stretch the money covers, in words: "this week". Absent when the answer does not say. */
  spentFor?: string;
  /** What the money went to, by project, biggest first; zero rows are not here. */
  spentBy?: Array<[string, string]>;
  /** "Your agents worked 412 hours this week. One minute of supervision moved about 6 hours of work." */
  line?: string;
  rows: Array<{ id: string; n: string; att: number; deep: number; per: string }>;
  give: Array<{ id: string; t: string; why: string; save: number; done: string; on: boolean }>;
}

/** A page in front of the app: signed out, a link sent, an expired link, a used invite, a Space not answering, an invitation. */
export interface Door {
  id: string;
  title: string;
  text: string;
  /** The buttons in order; `to` goes to another page, `act` tells the shell what the person did. The first is the main one. */
  buttons: Array<{ t: string; to?: string; act?: string; main?: boolean }>;
  /** One small line under the buttons that goes to another page. */
  link?: { t: string; to: string };
}

/** One piece of a project's plan. */
export interface Piece {
  id: string;
  t: string;
  agent: string;
  by: string;
  state: 'running' | 'needs' | 'rests' | 'done';
  status: string;
  /** Where it stands, in a clause. */
  stand: string;
  /** Done when: [criterion, how it is checked, met 1 / open 0 / not yet judged absent]. */
  points: Array<[string, string, (0 | 1)?]>;
  /** The person, when the person holds it. */
  owner?: string;
  short?: string;
  rest?: string;
}
/** [id, who, when, text, source kind, source id, why] */
export type BoardItem = [string, string, string, string, string, string, string, string?];
export type Board3 = { questions: BoardItem[]; decisions: BoardItem[]; facts: BoardItem[] };
/** A project's head and Overview: the team, what is happening, one money total. The same facts as the goal's snapshot on the desktop. */
export interface ProjectState {
  id: string;
  n: string;
  lead: string;
  /** The person looking: the one a piece can be assigned to. */
  me: string;
  team: string[];
  /** Overview: label and lines of words (Progress, Running, Waiting, Needs you). */
  overview: Array<[string, string[]]>;
  /** Still a draft that this person may start. */
  draft?: boolean;
  /** What Start of that draft also allows, in words. */
  allows?: string[];
  /** "$600", while the goal is a draft and has a budget. */
  budget?: string;
  /** The lead by name, while the goal is a draft. */
  leadName?: string;
  /** "$212 of $600": one total, opens by tool; absent when nothing was spent. */
  spent?: string;
  automated?: string;
}

/** Real money spent on one project: one total that opens by tool and by thread. Nothing at zero is shown (L59). */
export interface Spent {
  project: { id: string; n: string };
  /** "$212"; "" when nothing was spent. */
  total: string;
  byTool: Array<[string, string]>;
  byThread: Array<[string, string]>;
}

/** Whether the person is away, and since when (when the product says). Away is a state: only urgent things notify, and Home opens on the catch-up. */
export interface Away {
  away: boolean;
  since?: string;
}
