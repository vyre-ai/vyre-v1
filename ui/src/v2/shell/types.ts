// The shell's types. SurfaceCtx and Surface are the shared contract (ui/src/v2/surface.ts); the shell adds what only a host has: the registry door and the faces.
import type { Unit } from "./measure.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";

export type { Surface, SurfaceCtx };

/** What the shell adds to the surface context. Both are optional: without `mountSurface` every window shows its surface's name, quietly. */
export interface ShellCtx extends SurfaceCtx {
  /** Mount a registered surface by name into an element; null when that name is not registered yet. */
  mountSurface?: ((name: string, el: HTMLElement, ctx: SurfaceCtx) => Surface | null) | undefined;
}

export interface Agent {
  id: string;
  name: string;
  state?: "awake" | "resting" | "working" | "needs" | undefined;
}
export interface Person {
  id: string;
  name: string;
  initials: string;
  color: string;
  email?: string | undefined;
}

/** One question that needs the person, shown in amber on a card and in the need-you panel. */
/** One answer to a question: the word tasks.act takes, and the button's words. */
export interface Answer {
  key: string;
  label: string;
}

export interface Ask {
  /** What it comes from, when an agent raised it: cards with the same one are shown as one. */
  cause?: string | undefined;
  id: string;
  project: string;
  text: string;
  detail?: string | undefined;
  /** The detail is a plan: one step a line, and drawn that way. */
  steps?: boolean | undefined;
  action: string;
  waited?: string | undefined;
  /** Since when it has waited (ms), so a card can say how long against the app's clock. */
  since?: number | undefined;
  /** When it was to be done (ms). Past it, a card says that instead of how long it has waited. */
  due?: number | undefined;
  urgent?: boolean | undefined;
  /** The task kind: "work" is a hand-in (tasks.decide); the others are held acts and requests (tasks.act). */
  kind?: string | undefined;
  /** Several people can answer it, so one of them cannot set it aside for all. */
  shared?: true | undefined;
  /** A question with its own two answers (Raise once, Stop): the server's word for each and what its button says. Without them the buttons are Allow and No; with a yes alone there is nothing to refuse. */
  yes?: Answer | undefined;
  no?: Answer | undefined;
  /** A question answered on a page of its own: the main button opens it. */
  link?: string | undefined;
  /** A warning (a failed run, a stuck agent): the main button goes to the thing and answers nothing. */
  opens?: { kind: string; id: string } | undefined;
  /** The agent that is waiting on the answer. */
  by?: string | undefined;
  /** The agent's own choices: pressing one is the answer. */
  choices?: Array<Answer & { detail?: string | undefined }> | undefined;
  /** The key of the choice the agent said it would take. */
  suggested?: string | undefined;
  /** More than one of the choices can be picked. */
  multi?: boolean | undefined;
  /** Why it is asked, when that says more than the line under the question. Behind "Why am I seeing this". */
  why?: string | undefined;
  /** The person's own words are an answer too. */
  words?: boolean | undefined;
  /** What would go out on a yes, shown as one line that opens. */
  goes?: { line: string; to: string; subject: string; body: string } | undefined;
  /** It must be read whole before a yes: the button opens its chat (where the card is) and approves nothing. */
  readIn?: { threadId?: string | undefined } | undefined;
  /** The chat it was asked in, when the server names one. */
  chat?: string | undefined;
  /** A stopped agent's card: the chat it was working in, and when it stopped (ms). */
  see?: string | undefined;
  stoppedAt?: number | undefined;
  /** A goal that waits for its Start: its id. The one button starts it, and there is nothing to refuse. */
  start?: string | undefined;
  /** What its Start allows, as short as a card needs it; the whole line is `detail`. */
  allows?: { text: string; rest: number } | undefined;
  /** A goal that missed its date: its id. It has two answers of its own (missed.ts). */
  missed?: string | undefined;
}

/** Back from Away: decisions waiting first, then what was done without asking (each can be undone), then what changed (L58). */
export interface CatchUp {
  /** The digest, so reading it can be marked seen. */
  id?: string | undefined;
  asks: Ask[];
  did: CatchUpLine[];
  changed: CatchUpLine[];
  /** What did not finish. */
  stuck?: CatchUpLine[];
}
/** One line of the catch-up, and the place it opens when it is about one. */
export interface CatchUpLine {
  id: string;
  text: string;
  project?: string | undefined;
  open?: { kind: string; id?: string | undefined } | undefined;
}

/** A Space the person belongs to (a person's own Space is the one called Personal). */
export interface SpaceRef {
  id: string;
  name: string;
  active: boolean;
  /** Where that Space is: switching opens this address (the sign-in carries over or asks). */
  address?: string | undefined;
  /** Saved on this device: the app switches to it. */
  here?: boolean | undefined;
  /** Its sign-in ran out: a press leads to signing in. */
  signIn?: boolean | undefined;
  /** The person's old chats are in this one, and this Home has yet to say so. */
  chats?: boolean | undefined;
}

/** One line in search: an agent, a person, a project, or a place in the app. */
export interface Hit {
  kind: "agent" | "person" | "project" | "place";
  id: string;
  title: string;
  sub: string;
  /** The heading this row stands under, when it does not belong to the rows above. */
  group?: "Imported" | undefined;
  /** A moved chat nobody has gone on with: picking it goes on with it. */
  moved?: true | undefined;
  /** The talk before the one of now, a small line under its chat. */
  before?: true | undefined;
  /** A chat whose row offers Archive. */
  arch?: true | undefined;
  /** An archived chat, shown under the open "Archived" line with "Bring back". */
  put?: true | undefined;
  /** The "Archived" line itself, with how many it holds; `open` once pressed. */
  fold?: { n: number; open: boolean } | undefined;
  agent?: Agent | undefined;
  person?: Person | undefined;
  icon?: string | undefined;
  /** What opens it, when it is not a project or a chat (a file, a setting, an automation). */
  open?: { kind: string; id: string; at?: string | undefined; /** the words that found `at` */ find?: string | undefined; mainOf?: string | undefined } | undefined;
}

export interface Project {
  id: string;
  /** The project the goal belongs to: its money is read by this id from the spend log. */
  projectId?: string | undefined;
  /** Short name, two words at most, used in tabs and sentences. */
  short: string;
  /** The outcome sentence, the card's title. */
  title: string;
  team: Agent[];
  num: string;
  of: string;
  /** A word instead of a number ("Exploring three directions"). */
  word?: string | undefined;
  wordSub?: string | undefined;
  steps?: string[] | undefined;
  stepAt?: number | undefined;
  trend: string;
  traj?: number[] | undefined;
  pace?: [number, number] | undefined;
  target?: number | undefined;
  line: string;
  ask?: Ask | undefined;
  paused?: boolean | undefined;
  /** Nobody has started it yet. */
  draft?: boolean | undefined;
  /** Its date passed before it was done. */
  missed?: boolean | undefined;
  /** Real money spent, in dollars. Nothing is shown at zero. */
  spent: number;
  budget?: number | undefined;
  running: number;
  /** How long since anything moved, for the quiet look of a still card. */
  last?: string | undefined;
  /* what the tile draws from; a fact the server has not sent is absent */
  /** When the goal started and when it is due, in milliseconds. */
  from?: number | undefined;
  to?: number | undefined;
  /** The number over time, oldest first, what it was at the start, and whether less is better. */
  readings?: { at: number; value: number }[] | undefined;
  start?: number | undefined;
  down?: boolean | undefined;
  /** How to write a value of the number (measure.ts: written). */
  unit?: Unit | undefined;
  /** Stages or tasks passed, and the next open one. */
  stops?: { done: number; total: number; what: "stages" | "tasks"; now?: string | undefined } | undefined;
  /** What happened on each of the last 14 days, today last. */
  days?: number[] | undefined;
  /** Work that repeats: how the last runs went, oldest first, and when the next one is. */
  runs?: { ok: boolean[]; next: number } | undefined;
  /** The goal's own status (active, paused, done and so on). */
  status?: string | undefined;
}

export interface Screen {
  name: string;
  /** Project ids, in wall order. */
  items: string[];
}

/** The first-run checklist (home.checklist): what a new owner does first, each step done once it is. Hidden once all are done or dismissed. */
export interface Checklist {
  visible: boolean;
  items: Array<{ key: string; title: string; done: boolean; ask?: string; askName?: string }>;
}

export interface Counts {
  running: number;
  needs: number;
  messages: number;
}

/** The Space and the person, read from the runtime's own session reads. */
export interface Space {
  name: string;
  me: Person;
}

/** The person's account in this Space, for the head of the account menu. */
export interface Account {
  role: string;
  kind: string;
}

/** What the phone's lock screen shows: the urgent things, grouped (L58). */
export interface LockItem {
  id: string;
  title: string;
  body?: string | undefined;
  count: number;
  /** "here": the lock screen shows Allow and Deny. "open": a money, keys or code hold, which the server will not decide from here; the card shows Open instead (L58). */
  decide: "here" | "open";
  /** What the hold is about, so Open can open its card. */
  subject?: { type: string; id: string } | undefined;
}

export type FileState = "working" | "changed" | "answered" | "failed";
/** What Home says about the file an agent was last asked about. */
export interface FileLine {
  file: string;
  name: string;
  agent: string;
  state: FileState;
}

/** An archived project, listed under the "Archived" line of Home. */
export interface Archived { id: string; title: string }
