// Work (L57): a project's one browser and its terminals. Every read and every action the surface makes, as typed names.
// Ported from prototypes/next-proc (work.js). Text from data is set as text; the surface never reads a clock or a network for data.

/** The icon and the stand-in page of a tab. */
export type PageKind = "findy" | "inst" | "apollo" | "cal" | "meta" | "site" | "pr" | "blank";
/** How the line in the capsule is drawn: the face's state. */
export type Tone = "working" | "needs" | "done" | "resting" | "idle";

/** The one line the capsule says while a tab or terminal is in front ("Sage is checking 94 new emails, 61 done"). */
export interface Line {
  /** the agent whose face is drawn */
  agent: string;
  text: string;
  tone: Tone;
}

/** Where the agent's pointer is on the page. `target: "check"` is the stand-in page's row being checked; x and y are in a frame of w by h. */
export interface Pointer {
  agent: string;
  target?: "check";
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  label?: string;
}

/** What the page area holds for a tab. */
export type PageView =
  | { kind: "stand-in"; page: PageKind; done?: number; total?: number }
  | { kind: "live" }
  | { kind: "none"; why: string };

export interface TabInfo {
  id: string;
  title: string;
  /** the address, host first: "app.findymail.com/verify" */
  url: string;
  icon: PageKind;
  /** the agent working in it, by key; its face shows in the strip while `working` */
  agent?: string;
  working?: boolean;
  /** set when the tab sleeps: the time it fell asleep, "12:40" */
  asleep?: string;
  /** the page needs the person's sign-in */
  signin?: boolean;
  line: Line | null;
  page: PageView;
  pointer?: Pointer;
  /** the person holds this one; absent: `WorkState.control` says it for everything */
  held?: boolean;
}

export interface TermInfo {
  id: string;
  name: string;
  agent?: string;
  running: boolean;
  /** minutes it has run, shown in the strip while it runs */
  minutes?: number;
  /** set when the job finished and the log is kept: "Finished at 13:02, exit 0. This tab leaves the strip at 13:07." */
  finished?: string;
  line: Line | null;
  /** see TabInfo.held */
  held?: boolean;
  /** Somebody else opened it: only they type there, so there is no hand on it. */
  theirs?: true;
  /** why it stays, or when it closes by itself: said when the tab is pointed at */
  stays?: string;
  closesAt?: number;
}

export interface WorkState {
  project: string;
  /** the whole browser sleeps */
  asleep: boolean;
  since?: string;
  tabs: TabInfo[];
  terms: TermInfo[];
  /** the person holds the controls */
  control: boolean;
  /** the person who may hold them: name and the ring colour on the tab */
  me?: { name: string; color?: string };
}

export interface TermView {
  /** p: a command typed (with its prompt), d: dim, o: output, empty: plain */
  lines: Array<["p" | "d" | "o" | "", string]>;
  running: boolean;
  /** The program is reading a hidden prompt (a password); left out where the read can not say. */
  hidden?: boolean;
}

export interface ListRow {
  id: string;
  name: string;
  /** "Chrome with 4 tabs, 2 terminals, 1 asleep" or "Asleep. Wakes when someone needs it." */
  summary: string;
  asleep: boolean;
  agent: string;
  when: string;
}

export type Queries = {
  /** The project's browser, terminals and who holds control. Watched. `start` carries the scene tokens a sample may honour. */
  "work.state": { in: { project: string; start?: string[] }; out: WorkState | null | { failed: true } };
  /** One terminal's output. Watched while it is in front. */
  "work.term": { in: { project: string; term: string }; out: TermView };
  /** The quiet list across projects. */
  "work.list": { in: Record<string, never>; out: { line: string; rows: ListRow[] } };
};

export type Actions = {
  /** Take control (on) or give it back (off): everything the person holds here, or with `only` just this tab. Answers the line the agent says where things stand. */
  "work.control": { in: { project: string; on: boolean; tab?: string; only?: true }; out: { note?: string } };
  /** Wake a sleeping tab, or the whole browser when `tab` is absent. */
  "work.wake": { in: { project: string; tab?: string }; out: { ok: boolean } };
  "work.close": { in: { project: string; tab: string }; out: { ok: boolean } };
  "work.new": { in: { project: string; kind: "tab" | "term" }; out: { id: string } };
  /** What was typed in a terminal under control, and the key that ends it: Enter when none is given (keys.ts). */
  "work.term.input": { in: { project: string; term: string; line: string; end?: string }; out: { ok: boolean } };
  /** The sign-in sheet: Sign in here (the person takes the page) or Run in my Chrome. */
  "work.signin": { in: { project: string; tab: string; how: "here" | "mychrome" }; out: { note?: string } };
};

/** Streams: the live picture of a tab. Frames are binary JPEG; text frames are `{ t: "refused", reason }`. Messages up are `{ t: "move" | "down" | "up" | "key" | "type" | "scroll", ... }`. Asked again with a new `control` when control changes hands. */
export type Streams = {
  "work.frames": { in: { project: string; tab: string; control: boolean } };
  /** One terminal's screen as numbered changes (term-feed.ts). Up: `{ t: "resync" }` asks for the whole screen. */
  "work.term.live": { in: { project: string; term: string } };
};
