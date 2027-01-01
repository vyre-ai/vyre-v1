// The shell's one store and its parts. `createApp` builds the frame's DOM and the state; the other files (render, stage-dom, history, actions, events) each add
// their functions to the same `App`, so no module holds state of its own and two mounts never share any.
import { homeAsked } from "../home-question.ts";
import type { HomeAsked } from "../home-question.ts";
import { chromeUse } from "./chrome.ts";
import type { ChromeRow, ChromeUse } from "./chrome.ts";
import type { PathMenu } from "./path-menu.ts";
import { noReminders } from "./reminders.ts";
import type { Reminders } from "./reminders.ts";
import type { MissedState } from "./missed.ts";
import type { ChatRow, OldChat } from "./chat-list.ts";
import type { Naming } from "./first-project.ts";
import type { Hello, Made } from "../begin.ts";
import { addHtml, setHtml } from "./dom.ts";
import { newNav } from "./nav.ts";
import { noOldWork } from "./old-work.ts";
import type { OldState } from "./old-work.ts";
import type { Nav, Vis } from "./nav.ts";
import { createNotch } from "./notch.ts";
import type { Notch } from "./notch.ts";
import type { Queries } from "./queries.ts";
import { newStage } from "./stage.ts";
import type { Pane, Stage, Target } from "./stage.ts";
import type { Archived, Account, Ask, CatchUp, Checklist, Counts, Hit, Project, Screen, ShellCtx, Space, SpaceRef, Surface } from "./types.ts";
import { composerHtml } from "./view.ts";
import type { Recent } from "./recent.ts";
import type { Attach } from "./attach.ts";

type Out<K extends keyof Queries> = Queries[K]["out"];

export interface ShellState {
  theme: "light" | "dark";
  space: Space | null;
  spaces: SpaceRef[];
  /** The projects as read, with only the ask the server put on each; `projects` is the same with the waiting asks joined on. */
  raw: Project[];
  projects: Project[];
  screens: Screen[];
  /** The server keeps a person's own screens; without that, no new one is offered. */
  screensKept: boolean;
  screen: number;
  counts: Counts;
  asks: Ask[];
  /** The two sources of asks: tasks, and apps asking to join. `merge` puts them together. */
  taskAsks: Ask[];
  taskNeeds: number;
  /** The asks this person set aside, and whether their line in the need-you panel is open. */
  aside: Ask[];
  asideOpen: boolean;
  waiting: Ask[];
  /** Goals that wait for this person: to start them, or because they missed their date. */
  starts: Ask[];
  /** The answer being given to a goal that missed its date. */
  missed: MissedState;
  /** The project whose amber question is open on its card. */
  openAsk: string | null;
  /** The choice picked on an agent's question, by ask, until Approve sends it. */
  picked: Record<string, string[]>;
  typed: Record<string, string>;
  account: Account | null;
  email: string | null;
  /** The company has a Dashboard page, so Home has a tab for it. */
  dashboard: boolean;
  /** The agents somebody made, for Home before there is a project. */
  made: Omit<Made, "face">[];
  hello?: Hello | undefined;
  awayOn: string | null;
  /** The person has just come back: the need-you panel reads as the one catch-up. */
  catchup: CatchUp | null;
  /** Catch-up items the server has said yes to undoing. */
  undone: Set<string>;
  /** The first-run checklist, while it is not done or dismissed. */
  checklist: Checklist | null;
  /** The checklist's full list is showing. */
  checklistOpen: boolean;
  /** The first project is being named, under the checklist line. */
  naming: Naming | null;
  /** The space has other people in it: not a personal one. */
  shared: boolean;
  /** Work found in the person's old chats. */
  old: OldState;
  /** The archived projects, and whether their line on Home is open. */
  archived: Archived[];
  archivedOpen: boolean;
  /** The Space that holds the person's old chats, from the moment Home says so until the app is opened again. */
  chatsIn: string;
  /** The app was told that the person has seen that line. */
  chatsTold: boolean;
  /** the last talks, shown above the box on Home */
  recent: Recent;
  /** One line on Home when what was asked for could not be opened. */
  lost: string;
  /** Which of the two reads behind Home's headline have answered. */
  read: { projects: boolean; needs: boolean; failed: boolean };
  tray: boolean;
  /** What the windows menu reads when it opens: the chats, and which of them an agent is working in. */
  winLive: { chats: ChatRow[]; working: string[] };
  /** The account menu, the windows menu, a history list, or a window's "More" is open. */
  menu: "me" | "windows" | { hist: { x: number; y: number } } | { more: { key: string; x: number; y: number } } | { add: { x: number; y: number } } | { unread: { rows: Array<{ threadId: string; title: string; unread: number }>; x: number; y: number } } | { nav: { x: number; y: number } } | { folders: { x: number; y: number; up: boolean; box?: boolean } } | { path: PathMenu } | null;
  /** Reminders that went off and are not closed yet (reminders.ts). */
  reminders: Reminders;
  /** Search. `only`: opened from "Chats", so it lists and searches chats alone; `failed`: they could not be read. */
  pal: { q: string; sel: number; hits: Hit[]; only?: boolean; failed?: boolean; reading?: number; /** The "Archived" part of "Chats" is open. */ archivedOpen?: boolean; chats: ChatRow[]; old: OldChat[]; oldFailed?: boolean; people: Record<string, string> } | null;
  stage: Stage;
}

export interface Live {
  pane: Pane;
  article: HTMLElement;
  mount: HTMLElement;
  surface: Surface | null;
  /** A chat: the place its Activity panel is drawn in, and what it was last told about it. */
  side?: HTMLElement;
  sideSaid?: string;
  /** what the window was last told about showing its own box */
  ownBox?: boolean;
}

/** A failure a surface reported (onAction type "failed"): shown once, quietly, in the window it came from. */
export interface Notice {
  what: string;
  at: number;
  sentence: string;
  retry: (() => void) | null;
}

export interface App {
  /** Which agents are using Chrome. */
  chrome: ChromeUse;
  ctx: ShellCtx;
  S: ShellState;
  nav: Nav;
  navState: { lastVis: Vis | null; lock: boolean };
  /** The place last told to the host (null: not yet), and one the host asked for before the data was read. */
  placeState: { last: string | null; pending: string | null };
  root: HTMLElement;
  sg: HTMLElement;
  top: HTMLElement;
  stageEl: HTMLElement;
  panesEl: HTMLElement;
  floor: HTMLElement;
  flIn: HTMLElement;
  dock: HTMLElement;
  field: HTMLTextAreaElement;
  /** The files waiting on the one composer. */
  attach: Attach;
  /** The question shown above the box, if one is. */
  asked: HomeAsked;
  home: HTMLElement;
  live: Map<string, Live>;
  notices: Map<string, Notice>;
  /** Projects read by their own id that Home's list does not hold. */
  found: Project[];
  /** Go Home and say that what was asked for is not there. */
  lose(): void;
  notch: Notch;
  get<K extends keyof Queries>(q: K, input?: Queries[K]["in"]): Promise<Out<K>>;
  /** Take an action. A name the product cannot do yet is quiet (it is in GAPS.md); any other failure is reported up as a "failed" action. */
  /** Take an action. A name the product cannot do yet is quiet (it is in GAPS.md); any other failure is reported up as a "failed" action and comes back as the server's sentence (null when it worked or could not be done at all). */
  tell(name: string, input?: unknown): Promise<string | null>;
  renderTop(): void;
  renderWall(): void;
  /** Reads what was set aside, from the first moment it can show: nothing else waits, or the need-you panel is open. */
  readAside(): void;
  /** The last talks above the box. */
  renderRecent(): void;
  /** stops following the file Home has a line about */
  dropFileLine(): void;
  renderLayers(): void;
  drawPalette(keepInput: boolean): void;
  renderStage(): void;
  render(): void;
  syncNav(): void;
  closeLayers(): void;
  /** Opens a place. The answer says whether it is there now; see SurfaceCtx.onOpen. */
  go(t: Target, how?: { agent?: boolean; from?: string }): void | boolean | Promise<boolean>;
  setAway(on: boolean): void;
  goNav(dir: -1 | 1): boolean;
  goTo(j: number): void;
  /** Go to a place the host named (see place.ts). */
  goPlace(place: string): void;
  load(): Promise<void>;
  /** Read the projects' money from the spend log, all in one call (engine.spend.by_space), and put it on the cards; while the log cannot answer they keep the goals' own figures. */
  spend(): Promise<void>;
  /** The one composer's sentence: start a real chat with the Assistant, post it, open it. */
  ask(text: string, files?: File[], how?: { own?: boolean }): Promise<void>;
  /** The projects with the ask that waits on each joined on. */
  join(): void;
  /** Rebuild the asks and their count from both sources. */
  merge(): void;
  /** Read the apps asking to join, and keep reading while the server says this person is waiting for one. */
  listen(): Promise<void>;
}

const none = (): void => undefined;

export function createApp(el: HTMLElement, ctx: ShellCtx): App {
  const root = document.createElement("div");
  root.className = "v2-shell v2";
  root.dataset["theme"] = ctx.theme;
  setHtml(root, '<div class="sg whole"><header class="sg-top"></header><div class="sg-stage n1" hidden><div class="sg-panes"></div></div><section class="sg-floor"><div class="fl-in"></div></section></div>');
  el.appendChild(root);
  const q = <T extends HTMLElement>(s: string): T => root.querySelector(s) as T;
  const sg = q<HTMLElement>(".sg");
  const panesEl = q<HTMLElement>(".sg-panes");
  setHtml(panesEl, '<svg class="x7-nback vn-back" aria-hidden="true"><path class="f"/></svg>');
  addHtml(sg, "beforeend", composerHtml("Ask anyone, or start anything"));
  addHtml(sg, "beforeend", '<button class="x7-home vn-alone" data-vn="1" data-act="wall-toggle" aria-label="All projects"></button>');
  const S: ShellState = {
    theme: ctx.theme,
    space: null,
    spaces: [],
    raw: [],
    projects: [],
    screens: [],
    screensKept: false,
    screen: 0,
    counts: { running: 0, needs: 0, messages: 0 },
    asks: [],
    taskAsks: [],
    taskNeeds: 0,
    aside: [],
    asideOpen: false,
    waiting: [],
    starts: [],
    missed: null,
    openAsk: null,
    picked: {},
    typed: {},
    account: null,
    email: null,
    dashboard: false,
    made: [],
    hello: undefined,
    awayOn: null,
    catchup: null,
    undone: new Set(),
    checklist: null,
    checklistOpen: false,
    naming: null,
    shared: false,
    old: noOldWork(),
    archived: [],
    archivedOpen: false,
    chatsIn: "",
    chatsTold: false,
    recent: { chats: [], people: {} },
    lost: "",
    read: { projects: false, needs: false, failed: false },
    tray: false,
    winLive: { chats: [], working: [] },
    reminders: noReminders(),
    menu: null,
    pal: null,
    stage: newStage(),
  };
  const app: App = {
    ctx,
    chrome: chromeUse({ now: () => ctx.now(), members: async (projectId) => ((await ctx.data.get("shell.members", { projectId })) as string[] | null) ?? [], redraw: () => app.renderStage(), watch: (cb) => ctx.data.watch("shell.chrome", undefined, (v) => cb((v as ChromeRow[] | null) ?? [])), later: (ms, fn) => ctx.later(ms, fn) }),
    S,
    nav: newNav(),
    navState: { lastVis: null, lock: false },
    placeState: { last: null, pending: null },
    root,
    sg,
    top: q(".sg-top"),
    stageEl: q(".sg-stage"),
    panesEl,
    floor: q(".sg-floor"),
    flIn: q(".fl-in"),
    dock: q(".sg-dockbar"),
    field: q(".x7-field"),
    attach: null as unknown as Attach,
    asked: homeAsked(),
    home: q(".x7-home"),
    live: new Map(),
    notices: new Map(),
    found: [],
    lose: () => {},
    notch: null as unknown as Notch,
    get: (name, input) => ctx.data.get(name, input) as Promise<Out<typeof name>>,
    async tell(name, input) {
      try {
        await ctx.data.act(name, input);
        return null;
      } catch (e) {
        if (e instanceof Error && e.name === "NotAvailableError") return null;
        const sentence = (e as { sentence?: string }).sentence ?? "Couldn't do that. Try again.";
        ctx.onAction({ type: "failed", what: name, sentence });
        return sentence;
      }
    },
    dropFileLine: none,
    renderTop: none,
    renderWall: none,
    readAside: none,
    renderRecent: none,
    renderLayers: none,
    drawPalette: none,
    renderStage: none,
    render: none,
    syncNav: none,
    closeLayers: none,
    go: none,
    setAway: none,
    goNav: () => false,
    goTo: none,
    goPlace: none,
    load: async () => undefined,
    spend: async () => undefined,
    ask: async () => undefined,
    join: none,
    merge: none,
    listen: async () => undefined,
  };
  app.notch = createNotch({ root, still: () => false, needs: () => S.counts.needs, onContext: (x, y) => ctx.onAction({ type: "ground-menu", x, y }) });
  return app;
}
