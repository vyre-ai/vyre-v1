// The room's behaviour, with no document in it: state in, trees out, presses and keys in. `mount` (index.ts) is the thin layer that draws the trees.
import { holdOf } from "./away.ts";
import { markChosen } from "./cos-note.ts";
import { createFull } from "./account-full.ts";
import { barInFront } from "./ask-dock.ts";
import { GROUP_PRESSES, groupPress } from "./ask-group.ts";
import { createRefusal } from "./ask-refusal.ts";
import { boxAnswer, waiting } from "./box-answer.ts";
import { SHUT } from "../provider/shut.ts";
import { pressJob } from "./job.ts";
import { fromHome, homeSaid } from "../home-say.ts";
import { opensAs } from "../md.ts";
import type { SlashAction } from "../at-list.ts";
import { createAside, sideQuestion } from "./aside.ts";
import { feedbackWords, openReportProblem } from "../../States/report-event.ts";
import { atWork, createQueued } from "./queued.ts";
import { createSendNow } from "./send-now.ts";
import type { PressMods } from "./send-now.ts";
import { keptWords } from "../kept-words.ts";
import { notSentReason } from "../send-why.ts";
import { ASK_FOR_LICENSE } from "../../../../lib/words/license-ask.ts";
import { createFiles } from "./attach.ts";
import type { Over } from "../drop-files.ts";
import { createBox } from "./box.ts";
import { fromDevice } from "./device-first.ts";
import { createEarly } from "./early.ts";
import { createRoomTalk } from "./talk.ts";
import { createWarm } from "./warm.ts";
import { createRoomRead } from "./read.ts";
import type { AudioOut } from "../huddle/media.ts";
import type { RoomTalk } from "./talk.ts";
import type { TalkDeps } from "../../Composer/talk.ts";
import { createGoals } from "./start.ts";
import { createMaking } from "./make-project.ts";
import { copyContext } from "../copy-context.ts";
import { createAsks } from "./asks.ts";
import { needLines, takeSecret } from "./needs.ts";
import { POLL_MS, watchThread } from "./watches.ts";
import { hasOpenWork } from "./work-truth.ts";
import { createOpened } from "./opened.ts";
import { followName } from "./renamed.ts";
import { createKeys } from "./keys.ts";
import { askLead, pickFirstLead } from "./unled.ts";
import { createAbsent } from "./absent.ts";
import { chooseLead, chooseMark, loadProject, mainRow, plainComposer, plainHead, threadsQuery, withMain } from "./project-data.ts";
import { SIDE_AT, SIDE_PX } from "./side.ts";
const LIST = "threads";
import { agentMain, agentThreadsQuery, besideAgent } from "./agent-side.ts";
import { createTidy } from "./tidy.ts";
import { composerShowsName, groupThreads, headFit, pickInitial, rowOrder, viewSig } from "./model.ts";
import type { Composer, Crew, Message, RoomHead, Thread, ThreadView } from "./queries.ts";
import { oldWordsFromMessages } from "./old-words.ts";
import type { OldArchiveMessage } from "./old-words.ts";
import type { SurfaceCtx } from "../surface.ts";
import { readPeople } from "./people.ts";
import { createAgain, troubleOf } from "./again.ts";
import { startInBox } from "../begin.ts";
import { forGuest, guestMay } from "./guest.ts";
import type { GuestLevel } from "./guest.ts";
import { readCatchUp } from "./catch-up.ts";
import { createChatMenu } from "./chatmenu.ts";
import { createFind } from "./find.ts";
import { createDayJump } from "./held-date.ts";
import { threadArchive } from "./thread-archive.ts";
import { setSide, sideOpen, unfoldRow } from "./work-side.ts";
import { takeOffer } from "./offer.ts";
import type { Instrument } from "./instruments.ts";
import { createSpot } from "./spot.ts";
import { factsOf, mayRename } from "../chatmenu/chatmenu.ts";
import { brainAfterSaid, chooseBrain, chooseEffort, openAccount, openAi, readBrain } from "./brain.ts";
import { readWrote } from "./wrote.ts";
import { readKept, undoKept } from "./kept.ts";
import { readMine } from "./empty.ts";
import { goOnHere, readCameOver } from "./came-over.ts";
import { compactNow, readFull } from "./full.ts";
import { readFolderNotes } from "./folder-notes.ts";
import { choosePlace, readPlaces, RUNS } from "./runs-on.ts";
import type { PlacePick } from "./runs-on.ts";
import { readShorter } from "../shorter.ts";
import { exportChat } from "./export.ts";
import { saveFile } from "../save-file.ts";
import { createChapters } from "./chapters.ts";
import { createLive } from "./turns.ts";
import { createUnder } from "./under.ts";
import { alsoIn, CANNOT_KEEP, deliver, forget, keep, keyFor, letGo, lostFiles, onHeld, onItsWay, onSaying, pending, opening, resend, said, takeOld, unsent, waitingAny } from "../outbox.ts";
import type { Unsent } from "../outbox.ts";
import { createMsgActions } from "./msg.ts";
import { firstName, placeholderFor, roomView, nameOf } from "./view.ts";
import type { RoomState } from "./view.ts";
import type { VNode } from "./vnode.ts";

const NO_GUEST_FILES = "Guests can't send files.";

export type Focus = "filter" | "field" | "thread" | "edit" | "menu" | "find" | "picker" | null;

export interface Room {
  /** Show this message and mark the words that found it (a search result). */
  spot(found: { at: string; q: string }): void;
  /** what "/" offers in the box */
  actions(): SlashAction[];
  state: RoomState;
  tree(): VNode;
  ready: Promise<void>;
  /** where the mount should put the cursor after the next paint, once */
  takeFocus(): Focus;
  /** whether the person just sent something from the box, once: the next paint brings them down to it */
  takeSent(): boolean;
  act(name: string, data?: Record<string, string>): Promise<void>;
  point(ask: string | undefined): void;
  /** "Copy context": the page of the chat now showing, onto the clipboard */
  copyContext(anchor: HTMLElement): Promise<void>;
  input(which: "field" | "filter" | "find" | "seek" | "cmname" | "edit" | `own:${string}` | `secret:${string}`, value: string): boolean;
  key(scope: "field" | "filter" | "menu" | "edit" | "seek", key: string, mods?: PressMods): boolean;
  say(text: string, more?: File[]): boolean;
  /** Files pasted or dropped onto the chat. */
  addFiles(chosen: File[]): boolean;
  /** What a file dragged over this chat would do; null while no chat is open here. */
  filesOver(): Over | null;
  filesSay(sentence: string): void;
  hint(): string;
  /** Begin a sentence in the box once the chat is open ("goal"); nothing is sent, and a guest's box is left alone. */
  begin(way: string): Promise<void>;
  setWidth(w: number): void;
  /** another window stands beside this chat, so nothing of its own may */
  setCrowded(on: boolean): void;
  setCtx(next: Partial<SurfaceCtx>): void;
  destroy(): void;
  talk: RoomTalk;
  /** Set by the mount: words or the voice level moved while listening. */
  onHeard?: ((level?: number) => void) | undefined;
}

const OPENING = "The chat is still opening.";

export function createRoom(initial: SurfaceCtx, paint: () => void, talkDeps?: Partial<TalkDeps>, sound?: () => AudioOut): Room {
  let ctx = initial;
  let project = initial.id ?? "calls";
  let alive = true;
  let focus: Focus = null;
  let sent = false;
  let unwatch: (() => void)[] = [];
  let leaving: Promise<unknown> = Promise.resolve();
  /** The newest message already told to the Space as read. */
  let seen = "";
  let gen = 0;
  /** the imported chat whose whole old archive was already asked for, and by which chat */
  let oldFullAsked = "";

  /** whether this device has the list of threads hidden */
  const listChoice = keptWords("chat-list");
  const state: RoomState = {
    chat: null, me: "",
    sides: keptWords("work-side"), offersAway: keptWords("offer-away"), rowsOpen: new Set(),
    people: new Map(),
    head: null,
    threads: [],
    view: null,
    oldFull: null,
    gone: false,
    lost: null,
    composer: { lead: "", models: [], accounts: [], model: "", account: "" },
    opening: true,
    fit: headFit(900),
    compName: true,
    menu: { open: false, filter: "", sel: null, doneOpen: false },
    pop: null,
    openNotes: {},
    draft: "",
    files: {},
    sending: {},
    upload: {},
    notice: null,
    sendFailed: false,
    failedNotice: null,
    pause: null,
    own: project,
    live: null,
    holds: {},
    checking: {},
    model: "",
    account: "",
    effort: "",
    stamps: {},
    project: null,
    side: false,
    sideDone: false,
    threadsFolded: false,
    listOff: listChoice.has(LIST),
    archivedOpen: false,
    justArchived: "",
    beside: initial.beside,
  };
  /* a chat drawn before it is read: what was just said to it stands there at once. "c:new" is the chat whose number is not known yet */
  const aim = project.startsWith("c:") ? (project === "c:new" ? "" : project.slice(2)) : null;
  /** Words waiting for this chat from an earlier try, drawn once the signed-in person is known. */
  const drawFirst = (): void => {
    if (aim === null) return;
    const waiting = project === "c:new" ? opening() : pending(aim, state.me); // a chat not found yet does not know who is looking
    // words already drawn stay: an arrived message is told of once, and only a refused one is taken back (onHeld)
    if (!waiting.length) return;
    state.first = waiting.map((e) => e.text);
    // and they stay when the saved messages are drawn, until one of those is them
    state.saying = [...(state.saying ?? []).filter((x) => !waiting.some((e) => e.key === x.key)), ...waiting];
  };
  drawFirst();
  // words sent to the open chat from outside it (the bar, Home) are drawn before the server has them: the list already draws what is on its way, it only has to be told
  const unsaying = onSaying((e) => {
    if (!alive || e.me !== state.me || e.thread !== state.view?.thread.id) return;
    if (e.had === undefined) keep({ ...e, had: (e.had = said(state.view, e.me, e.text)) });
    state.saying = [...(state.saying ?? []).filter((x) => x.key !== e.key), e];
    repaint();
  });
  const unheld = onHeld((e) => {
    if (!alive || e.thread !== (state.view?.thread.id ?? aim)) return;
    state.first = [];
    if (state.saying) state.saying = state.saying.filter((x) => x.key !== e.key); // refused: they are back in the box
    if (state.view) catchUp(state.view.thread.id);
    repaint();
  });
  let width = 900;
  // a host that opens each chat as a new room hands in where half-written messages are kept
  const box = createBox(state, initial.drafts ?? keptWords("room"));

  const repaint = (): void => {
    state.now = ctx.now();
    if (state.pop !== "ai") {
      delete state.picker;
      delete state.ai;
    }
    box.keep();
    // once the message is read back its stand-in is dropped for good, so deleting the message later does not bring the words back
    const here = state.view;
    if (here && state.saying) state.saying = state.saying.filter((e) => e.thread !== here.thread.id || said(here, e.me, e.text) <= (e.had ?? 0));
    acct.sync();
    if (alive) paint();
  };
  const acct = createFull({ data: () => ctx.data, state, repaint: () => repaint(), retry: (turn) => room.act("retry", { turn }) });
  const warm = createWarm(() => ctx);
  const rows = (): string[] => rowOrder(groupThreads(state.threads, state.menu.filter), state.menu.doneOpen || (state.menu.filter.trim() !== "" && groupThreads(state.threads, state.menu.filter).done.length > 0));

  /** Does the list stand beside the chat: a project, or chats of one, in a wide enough window. */
  function fitSide(): void {
    state.sideFits = width >= SIDE_AT && (!project.startsWith("c:") || !!state.mate);
    state.side = state.sideFits && !state.listOff;
    state.compName = composerShowsName(state.side ? width - SIDE_PX : width);
  }
  const listQuery = () => (state.mate ? agentThreadsQuery(state.mate, state.people.get(state.mate)?.name ?? "", ctx.now()) : threadsQuery(state.project, project, ctx.now()));
  async function readThreads(): Promise<Thread[]> {
    const q = threadsQuery(state.project, project, ctx.now());
    // a guest may open a chat they are in but may not list chats: the one asked for is read alone
    const listed = state.guest ? await ctx.data.get("room.row", { thread: project.slice(2) }).then((t) => [t], () => []) : await ctx.data.get(q.name, q.input);
    if (!project.startsWith("c:")) return tidy.threads(withMain(state.project, listed));
    const beside = state.guest ? null : await besideAgent(ctx.data, listed as Thread[], project.slice(2), state.people, ctx.now());
    state.mate = beside?.agent;
    fitSide();
    state.fit = headFit(state.side ? width - SIDE_PX : width);
    return tidy.threads(beside?.threads ?? listed);
  }

  function tellNeeds(): void {
    ctx.onAction({ type: "needs", count: state.threads.filter((t) => t.status === "needs").length });
  }

  const tidy = createTidy(state, () => ctx.now());
  /** Takes a thread's view, and reads what each held approval in it asks (once per task). */
  const asks = createAsks(ctx, state, (id) => firstName(state, id), () => repaint(), () => alive);
  const goals = createGoals(ctx, state, project, () => repaint(), () => alive);
  const absent = createAbsent(ctx, state, () => repaint(), () => alive);
  const making = createMaking(() => ctx, state, () => repaint(), () => alive);
  const find = createFind({ state, data: () => tidy.older(ctx.data), later: (ms, fn) => ctx.later(ms, fn), repaint: () => repaint() });
  const toDay = createDayJump({ state, data: () => tidy.older(ctx.data), repaint: () => repaint() });
  const spot = createSpot({ state, reach: (id, dropped) => find.reach(id, dropped), later: (ms, fn) => ctx.later(ms, fn), repaint: () => repaint() });
  /* what an agent opened "here" while this chat was on screen */
  const opened = createOpened(
    () => ctx.now(),
    // it goes to the windows, where it takes the empty place or waits as a tab
    (t) => (t.close ? (ctx.onScreen?.close(t.id) ?? false) : ctx.onOpen(t, { agent: true })),
    // what is beside the chat goes with it: the agent may look at once, before the next look of this screen
    (thread, id) => void ctx.data.act("room.viewing", { thread, opened: id, ...(ctx.onScreen ? { beside: ctx.onScreen.list() } : {}) }).catch(() => null), // standard-ok: unsaid, the agent says it is not open
  );
  /** The whole old chat of an imported conversation, so a word found anywhere in it has its message to open. */
  const readOldFull = (v: ThreadView | null): void => {
    const source = v?.thread.oldChat;
    const old = v?.messages.find((m): m is Extract<Message, { k: "old" }> => m.k === "old" && m.by === state.me);
    if (!v || !source || !old) return;
    const asked = v.thread.id + ":" + source;
    if (oldFullAsked === asked) return;
    oldFullAsked = asked;
    const my = gen;
    void ctx.data
      .get("room.old_full", { conversationId: source })
      .then((raw) => {
        if (!alive || my !== gen || state.view?.thread.id !== v.thread.id) return;
        const got = raw as { messages?: OldArchiveMessage[] } | null;
        if (!got?.messages?.length) return;
        state.oldFull = { id: old.id, words: oldWordsFromMessages(got.messages, old.old.next) };
        repaint();
      })
      .catch(() => {
        if (my === gen) oldFullAsked = "";
      });
  };
  const chapters = createChapters({ state, data: () => tidy.older(ctx.data), repaint: () => repaint() });
  const setView = (v: ThreadView | null): void => {
    if (v && state.view?.thread.id === v.thread.id) find.keep(state.view.messages, v.messages);
    state.view = v;
    readOldFull(v);
    live.saved(v?.messages ?? []);
    void queued.fill();
    opened(v, state.me);
    if (v) void (readWrote(ctx.data, state, repaint), readKept(ctx.data, state, repaint));
    // a guest answers no request and starts no goal, so neither is asked for; a missing key is only its line
    if (state.guest) return needLines(state, v);
    asks.read(v);
    goals.read(v);
    absent.read(v);
  };
  /** The live line (turns.ts): the words a turn has written so far, else who is writing and what it is on. */
  const personName = (id: string): string => (id === state.me || state.people.get(id)?.agent === false ? firstName(state, id) : "");
  const live = createLive(
    (id) => firstName(state, id),
    (l) => ((state.live = l), void queued.fill(), repaint()),
    (thread) =>
      // the saved message is read again at once rather than at the next change
      ctx.data.get("room.thread", { thread }).then((v) => {
        const tv = alive && state.view?.thread.id === thread ? tidy.view(v) : null;
        if (tv) {
          setView(tv);
          live.line();
          repaint();
        }
      }),
    (ms, fn) => ctx.later(ms, fn),
    personName,
    // words for one agent stand in that agent's work only: the one they name, else the chat's own
    (m, by) => {
      const named = (m.calls ?? []).filter((id) => state.people.get(id)?.agent !== false);
      return named.length ? named.includes(by) : !state.composer?.lead || by === state.composer.lead;
    },
  );
  const under = createUnder({
    open: (thread, frame) => ctx.data.stream("session.turns", { thread }, { frame, state: () => undefined }),
    nameOf: (id) => firstName(state, id),
    later: (ms, fn) => ctx.later(ms, fn),
    onRows: (rows) => ((state.under = rows), repaint()),
  });

  /** Vyre did not answer: nothing of another chat stays under the sentence. Said once, not at every try. */
  const again = createAgain((ms, fn) => ctx.later(ms, fn), (why) => {
    if (state.lost === why && !state.view) return;
    [state.view, state.head, state.gone, state.lost] = [null, null, false, why];
    repaint();
  });
  let unwatchPeople: (() => void) | undefined;

  /** What is on screen has been read, so the number of new messages drops now, not only when the chat is left. A hidden window has shown nobody anything. */
  function markSeen(): void {
    const v = state.view;
    if (!v || (globalThis as { document?: { visibilityState?: string } }).document?.visibilityState === "hidden") return;
    const key = v.thread.id + " " + (v.messages.at(-1)?.id ?? "");
    if (key === seen) return;
    seen = key;
    // where nothing keeps a read marker yet the action is refused: nothing to do
    void ctx.data.act("room.seen", { thread: v.thread.id }).catch(() => null);
  }

  /** Whether an agent of the open chat should be offered a shorter name. */
  async function readShort(id: string): Promise<void> {
    const c = state.composer;
    const found = await readShorter(
      { agent: (a) => ctx.data.get("room.agent", { id: a }), role: () => ctx.data.get("room.role", {}) },
      [...state.people.values()],
      [...(state.view?.thread.faces ?? []), c?.lead ?? "", c?.agent ?? ""],
      state.me,
    );
    if (state.view?.thread.id !== id) return;
    state.shorter = found;
    if (found) repaint();
  }

  async function loadThread(id: string): Promise<void> {
    const my = ++gen;
    oldFullAsked = "";
    state.oldFull = null;
    state.live = null;
    if (state.find?.thread !== id) state.find = null;
    if (state.back?.thread !== id) state.back = null;
    spot.leave(id);
    state.crew = null;
    state.work = null;
    state.workAway = false;
    delete state.running;
    delete state.workPage;
    live.reset();
    for (const u of unwatch) u();
    unwatch = [() => (under.reset(), delete state.under)];
    let answered = false;
    // another chat of this window, opened before: its saved messages stand there while the Space is asked
    if (!state.opening && state.view?.thread.id !== id)
      void ctx.data.peek?.("room.thread", { thread: id }).then((v) => {
        const tv = v && !answered && alive && my === gen ? tidy.view(v) : null;
        if (!tv) return;
        tidy.resetSince();
        state.view = tv;
        readOldFull(tv);
        state.head = plainHead(state.project, project, state.threads.find((t) => t.id === id) ?? tv.thread);
        repaint();
      });
    const read = await Promise.all([ctx.data.get("room.head", { project, thread: id }), ctx.data.get("room.thread", { thread: id })]).catch((e: unknown) => {
      if (alive && my === gen && troubleOf(e) !== null) throw e;
      return null;
    });
    answered = true;
    if (!alive || my !== gen) return;
    state.lost = null;
    if (state.notice === OPENING) state.notice = null;
    // a link to a chat that was deleted, or that this person may not see: said, never a blank page
    state.gone = read === null;
    if (read === null) {
      state.view = null;
      state.head = null;
      if (state.guest) watchLevel(id, my);
      return repaint();
    }
    const [head, view] = read;
    setView(tidy.view(view));
    state.catchup = null;
    state.chapters = null;
    state.jump = null;
    delete state.date;
    if (state.view) void chapters.read(state.view);
    if (state.view)
      void readCatchUp(ctx.data, state.view, (by) => nameOf(state, by), state.people.get(state.me)?.name.split(" ")[0] ?? "").then((line) => {
        if (!alive || my !== gen || !line) return;
        state.catchup = { thread: id, line };
        repaint();
      });
    const row = state.threads.find((t) => t.id === id);
    state.head = (head as RoomHead | null) ?? (state.view || row ? plainHead(state.project, project, row ?? (state.view as ThreadView).thread) : null);
    state.menu.open = false;
    state.pop = null;
    if (state.project && state.composer) state.composer = { ...state.composer, lead: row?.lead || state.project.lead };
    if (state.composer) state.composer = { ...state.composer, agent: "", models: [], accounts: [] };
    void readMine(ctx.data, state, repaint);
    void readBrain(ctx.data, state, repaint);
    state.full = null;
    void readFull(ctx.data, state, repaint);
    void readFolderNotes(ctx.data, state, repaint);
    void readPlaces(ctx.data, state, repaint);
    state.shorter = null;
    void readShort(id);
    markSeen();
    spot.read();
    const renamed = followName(ctx, state, id);
    unwatch.push(
      ...watchThread(ctx, listQuery(), id, () => alive && my === gen, {
        frame: (f) => live.frame(f, id),
        live: (all) => live.read(all.map((t) => ({ by: t.by, text: firstName(state, t.by) + " is writing" + (t.text ? ": " + t.text : "") }))),
        under: (all) => under.read(all),
        view: (v) => {
          const tv = tidy.view(v);
          if (tv) void find.refresh(tv.older ?? null);
          // a re-read that found nothing new does not redraw
          if (tv && viewSig(tv) !== viewSig(state.view)) {
            setView(tv);
            // an answer has ended: the chat is fuller, and a note may have been added
            if (!tv.live) void readFull(ctx.data, state, repaint), void readFolderNotes(ctx.data, state, repaint), void readPlaces(ctx.data, state, repaint);
            live.line();
            repaint();
          }
          markSeen(); // also when nothing is new: the window may only now be looked at
          // the server answered again after being away: waiting messages go out, though the chat did not change
          const openId = state.view?.thread.id;
          if (openId && waitingAny(state.me)) catchUp(openId);
        },
        guest: !!state.guest,
        shut,
        crew: (c) => {
          if (JSON.stringify(c) === JSON.stringify(state.crew ?? null)) return;
          state.crew = c;
          repaint();
        },
        running: (all) => {
          if (JSON.stringify(all) === JSON.stringify(state.running ?? [])) return;
          state.running = all;
          repaint();
        },
        work: (w) => {
          if (JSON.stringify(w) === JSON.stringify(state.work ?? null)) return;
          state.work = w;
          repaint();
        },
        away: (a) => {
          if (a === !!state.workAway) return;
          state.workAway = a;
          repaint();
        },
        busy: () => !!(state.running?.length || state.crew?.working || state.crew?.needs || state.view?.live || state.live || state.workAway || (state.work ? hasOpenWork(state.work) : false)),
        threads: (v) => {
          state.threads = tidy.threads(withMain(state.project, v));
          renamed();
          tellNeeds();
          void ctx.data.get("room.head", { project, thread: id }).then((hd) => {
            const r = state.threads.find((t) => t.id === id);
            if (alive && my === gen) (state.head = (hd as RoomHead | null) ?? (r ? plainHead(state.project, project, r) : state.head)), repaint();
          });
        },
      }),
    );
    if (state.guest) watchLevel(id, my);
    void tellTitle(id);
    repaint();
    void mayName(id);
    void tellUnder(id);
  }

  /** The shell names the window by this: the chat's name, never its id. A thread opened beside is headed by the message it answers. */
  async function tellTitle(id: string): Promise<void> {
    const name = state.view?.thread.name ?? "";
    const from = state.beside ? state.view?.thread.from : undefined;
    const up = from ? ((await ctx.data.get("room.thread", { thread: from.thread }).catch(() => null)) as ThreadView | null) : null;
    const asked = up?.messages.find((m) => m.id === from?.message);
    const words = asked && "text" in asked ? asked.text.replace(/\s+/g, " ").trim() : "";
    const title = words ? `Reply to “${words.length > 40 ? words.slice(0, 39).trimEnd() + "…" : words}”` : name;
    if (alive && state.view?.thread.id === id) ctx.onAction({ type: "thread", id, title });
  }

  /** Replies hang under a chat: the path at the top names it, and only to a person who may read it. */
  async function tellUnder(id: string): Promise<void> {
    const up = state.threads.find((t) => t.id === id)?.from?.thread;
    if (!up) return;
    const row = state.threads.find((t) => t.id === up) ?? ((await ctx.data.get("room.row", { thread: up }).catch(() => null)) as Thread | null);
    if (alive && state.view?.thread.id === id) ctx.onAction({ type: "under", id, ...(row ? { under: up, title: row.name } : {}) });
  }

  /** The open chat is not this person's to read any more: nothing of it stays on screen, and nothing more is asked. */
  function shut(): void {
    talk.stop();
    read.stop();
    for (const u of unwatch) u();
    unwatch = [];
    live.reset();
    state.work = null;
    state.workAway = false;
    [state.view, state.head, state.live, state.crew, state.chat, state.pop, state.gone, state.lost] = [null, null, null, null, null, null, true, SHUT];
    state.menu.open = false;
    repaint();
  }

  /** Whether the title of this chat may be pressed to rename it. Until it is known, and where it is not, the title is plain text. */
  async function mayName(id: string): Promise<void> {
    if (state.guest) return;
    const row = await ctx.data.get("chatmenu.chat", { threadId: id }).catch(() => null);
    const f = factsOf(row, { me: state.me, names: {} });
    if (!alive || state.view?.thread.id !== id || !f.threadId || !mayRename(f) || agentMain(state.mate, state.threads, id)) return;
    state.renamable = id;
    ctx.onAction({ type: "renamable", id });
    repaint();
  }

  /** Follows what a guest may do here. Taken out, the chat closes; let back in, it is read again from the start. */
  function watchLevel(id: string, my: number): void {
    let out = false;
    const on = (l: unknown): void => {
      if (!alive || my !== gen) return;
      if (out && l !== "none") return void again.run(async () => ((state.threads = await readThreads()), loadThread(id)));
      out = l === "none";
      if (out || !state.gone) setLevel(l as GuestLevel | null);
    };
    unwatch.push(ctx.data.watch("room.level", { thread: id }, on));
  }

  /** What the server lets a guest do here now. "none": they were taken out while the chat was open, so it closes. */
  function setLevel(l: GuestLevel | null): void {
    state.guest = l ?? "asking";
    if (l === "none") [state.view, state.head, state.live, state.gone] = [null, null, null, true];
    repaint();
  }

  const talk = createRoomTalk({ ctx: () => ctx, state, box, repaint: () => repaint(), show: (level) => room.onHeard?.(level), began: () => read.stop(), deps: talkDeps });
  const read = createRoomRead({ ctx: () => ctx, state, repaint: () => repaint(), began: () => talk.stop(), sound });

  /** Leaving a thread clears its "Since you were here" line for next time. */
  function leave(): void {
    talk.stop();
    read.stop();
    msg.leave();
    refusal.flush();
    const id = state.view?.thread.id;
    // where nothing keeps a read marker yet the action is refused: nothing to do
    if (id) leaving = ctx.data.act("room.seen", { thread: id }).catch(() => null);
    tidy.resetSince();
  }

  async function open(id: string): Promise<void> {
    // the box is already at the chat that is on its way: only when none is, is this one simply open
    if (state.view?.thread.id === id && box.on(id)) {
      state.menu.open = false;
      focus = "field";
      repaint();
      return;
    }
    leave();
    box.show(id);
    // the shell puts it into the address: a reload stays here, and Back goes to the one before
    ctx.onAction({ type: "went", id, main: !!state.project && mainRow(state.project)?.id === id });
    await again.run(async () => {
      await loadThread(id);
      catchUp(id);
    });
    // only for the press itself: a chat that opens later by itself does not take the cursor from where you are
    focus = "field";
    repaint();
  }

  /** The chat the address names, or else the one this project opens on. */
  const target = (): string | undefined => state.threads.find((t) => t.id === ctx.view)?.id ?? (state.project && mainRow(state.project)?.id) ?? undefined;

  // the chat drawn from this device that the Space has not yet been asked about
  let unsaid: string | null = null;
  /** Another chat opened, or none: the drawn one is asked about all the same, so that a refusal deletes its saved copy. */
  const askSaved = (): void => {
    if (unsaid) void ctx.data.get("room.thread", { thread: unsaid }).catch(() => null); // standard-ok: the answer is for the saved copy, the screen has moved on
    unsaid = null;
  };
  const dropSaved = (): void => {
    if (!unsaid) return;
    askSaved();
    state.project = null;
    state.threads = [];
    state.view = null;
    state.head = null;
  };

  /** What this device saved of the chat that is about to open, on the screen at once. */
  const drawSaved = async (): Promise<void> => {
    const asked = (ctx.start ?? []).find((t) => t.startsWith("thread:"))?.slice(7) ?? ctx.view;
    const got = await fromDevice(ctx.data, project, asked?.startsWith("thr_") ? asked : undefined, ctx.now());
    // the Space was quicker, or the window moved on: what is there is newer
    if (!got || !alive || !state.opening || state.view) return;
    state.project = got.project;
    ({ people: state.people, me: state.me } = got.people);
    drawFirst();
    if (got.people.guest) state.guest = "asking";
    state.threads = tidy.threads(withMain(got.project, got.threads));
    state.view = tidy.view(got.view);
    tidy.resetSince();
    state.head = plainHead(got.project, project, state.threads.find((t) => t.id === got.id) ?? got.view.thread);
    unsaid = got.id;
    repaint();
  };

  const first = async (): Promise<void> => {
    fitSide();
    // nothing to read yet: the window of the chat itself takes this one's place in a moment
    if (project === "c:new") return void (state.opening = false); // drawn by mount right after
    void drawSaved();
    const [info, composer, last] = await Promise.all([loadProject(ctx.data, project), ctx.data.get("room.composer", { project }), ctx.data.get("room.last", { project })]);
    state.project = info;
    goals.read(state.view);
    const [who, space] = await Promise.all([readPeople(ctx.data, project), info ? ctx.data.get("session.space").catch(() => null) : null]);
    ({ people: state.people, me: state.me } = who);
    state.personal = (space as { kind?: string } | null)?.kind === "personal";
    drawFirst();
    if (!alive) return;
    if (who.guest) {
      state.guest = "asking";
      // a guest is told names only of who shares a chat with them: let back in, the names come after the chat
      unwatchPeople ??= ctx.data.watch("session.principals", {}, () => void readPeople(ctx.data, project).then((p) => ((state.people = p.people), repaint())));
    }
    state.threads = await readThreads();
    if (!alive) return;
    const c = composer as Composer | null;
    state.composer = c ?? plainComposer(state, info, project);
    // a guest is not told which agent answers: they write to the chat
    if (state.guest) state.composer = { ...state.composer, lead: "" };
    state.model = state.composer.model;
    state.account = state.composer.account;
    state.effort = "";
    state.accountUsed = null;
    // the frame names a thread of the address in the view; a host that opens the room alone says "thread:<id>"
    const asked = (ctx.start ?? []).find((t) => t.startsWith("thread:"))?.slice(7) ?? ctx.view;
    // a chat that belongs to no project is opened alone, as "c:<thread>"
    // a project opens on its main chat: you never have to think about where to write
    const main = info ? mainRow(info)?.id : undefined;
    const start = asked && state.threads.some((t) => t.id === asked) ? asked : project.startsWith("c:") ? project.slice(2) : main ?? pickInitial(state.threads, (last as string | null) ?? null);
    tellNeeds();
    // at a later try the sentence is already on the page: it is not read out again
    if (!state.lost) repaint();
    if (start) {
      box.show(start);
      await loadThread(start);
      if (unsaid === start) unsaid = null; // the Space has answered for this very chat
      else askSaved();
      catchUp(start);
      // nobody has written here yet (a new agent's chat): the next thing you do is type
      if (!state.guest && state.view && !state.view.messages.some((m) => m.k === "m")) focus = "field";
    } else {
      dropSaved();
      // the project's main chat is refused and there is no other to show: nowhere to write, and the page says why
      if (info?.shut) [state.gone, state.lost] = [true, SHUT];
    }
    state.opening = false;
    if (state.notice === OPENING) state.notice = null;
    spot.read();
    repaint();
    void readMine(ctx.data, state, repaint);
    void readCameOver(ctx.data, state, repaint);
    early.run();
  };
  const ready = again.run(first).catch((e: unknown) => {
    // a refusal takes away what this device drew; a Space that could not be reached leaves it
    if (troubleOf(e) === null) dropSaved();
    // a first read that failed is said: it must not read as still opening
    state.opening = false;
    state.notice = "This did not open. Reload to try again.";
    repaint();
    throw e;
  });

  const files = createFiles(() => ctx, state, () => repaint(), async (thread, message, busy) => {
    queued.sent(message, busy);
    const tv = tidy.view(await ctx.data.get("room.thread", { thread }).catch(() => null));
    if (alive && tv && state.view?.thread.id === thread) {
      setView(tv);
      void brainAfterSaid(ctx.data, state, repaint);
    }
  }, () => globalThis.crypto.randomUUID());

  const queued = createQueued({
    ctx: () => ctx,
    state,
    reread: (thread) => reread(thread),
    back: (thread, text) => {
      box.set(thread, [text, box.get(thread)].filter((x) => x.trim()).join(" "));
      if (!box.on(thread)) return;
      box.keep();
      focus = "field";
    },
    repaint: () => repaint(),
  });

  const sendNow = createSendNow({ ctx: () => ctx, state, queued, send: () => send(state.draft), press: (name) => void room.act(name), repaint: () => repaint() });

  const aside = createAside({ ctx: () => ctx, state, key: () => globalThis.crypto.randomUUID(), repaint: () => repaint(), alive: () => alive }, POLL_MS);

  /** An option the agent offered: it goes as it stands, and what is half-written or attached stays in the box. */
  function pick(text: string): Promise<void> | void {
    if (files.list().length) {
      state.notice = "Send or remove your file first, then choose.";
      return repaint();
    }
    talk.stop();
    return send(text, state.draft, true);
  }

  async function send(text: string, rest = "", pressed = false, written = !pressed): Promise<void> {
    // what was heard goes with this send; nothing said after it lands in the box
    talk.stop();
    state.sendFailed = false;
    state.failedNotice = null;
    const t = text.trim();
    const v = state.view;
    // Enter again on an empty box: what waits goes now
    const held = !t && !files.list().length ? queued.last() : null;
    if (held) return room.act("queued-now", { id: held });
    if (state.guest && !guestMay("send", state.guest)) return;
    // while another chat is still opening, the box already holds that chat's words
    const here = v && box.on(v.thread.id) ? v : null;
    const feedback = here && !state.guest ? feedbackWords(t) : null;
    if (feedback !== null) {
      state.draft = rest;
      box.keep();
      openReportProblem(feedback);
      return repaint();
    }
    if (here && !state.guest && t === "/btw") {
      state.notice = "Write your question after /btw.";
      return repaint();
    }
    // a side question goes beside the chat; with a file it would have to be posted, where the agent at work reads it
    if (here && files.list().length && !state.guest && sideQuestion(t)) {
      state.notice = "A side question can't carry a file. Remove the file, or leave out /btw.";
      return repaint();
    }
    if (here && files.list().length) {
      sent = written;
      return files.send(t);
    }
    // pressed before the chat is there: the words stay in the box
    if (t && !here && (state.opening || v)) {
      state.notice = OPENING;
      if (state.opening) early.send();
      return repaint();
    }
    if (!t || !here) return;
    const id = here.thread.id;
    const boxed = !pressed && !t.startsWith("/") && !state.msg?.quote ? boxAnswer(state) : null;
    if (boxed) {
      state.draft = rest;
      box.keep();
      // an answer that did not go out goes back into the box
      const back = () => box.set(id, [t, box.get(id)].filter((x) => x.trim()).join(" "));
      try {
        const held = await asks.say(id, boxed.ask, t);
        if (held) (back(), (state.notice = held));
        else await reread(id);
      } catch (err) {
        back();
        state.notice = notSentReason(err);
      }
      return repaint();
    }
    const asked = state.guest ? null : sideQuestion(t);
    if (asked) {
      state.draft = rest;
      box.keep();
      // a question that did not go out goes back into the box
      if (!(await aside.ask(id, asked))) box.set(id, [t, box.get(id)].filter((x) => x.trim()).join(" "));
      return repaint();
    }
    const quote = !pressed && state.msg?.quote?.thread === id ? state.msg.quote : undefined;
    const e: Unsent = { key: keyFor(state.me, id, t, pressed), me: state.me, thread: id, text: t, at: ctx.now(), had: said(here, state.me, t), ...alsoIn(state.me, id, t), ...(quote ? { replyTo: quote.id } : {}) };
    // words this browser cannot keep stay in the box until the server has them
    const safe = keep(e);
    if (!safe && onItsWay(e)) return forget(e.key);
    state.draft = safe || pressed ? rest : t;
    state.notice = safe ? null : CANNOT_KEEP;
    state.sendFailed = false;
    state.failedNotice = null;
    state.pop = null;
    if (quote) delete state.msg!.quote;
    let ok = false;
    let why: string | null = null;
    try {
      const going = deliver(e, post);
      sent = written;
      repaint();
      ok = await going;
      if (!ok) why = notSentReason(null);
    } catch (err) {
      ok = false;
      why = notSentReason(err);
    }
    // the words stayed in the box: the reason shows over them, with Try again
    if (!ok && box.on(id)) {
      const reason = why ?? notSentReason(null);
      state.notice = reason;
      state.sendFailed = true;
      state.failedNotice = reason;
    }
    if (!safe) {
      if (state.notice === CANNOT_KEEP) state.notice = null;
      if (ok && box.get(id).trim() === t) box.set(id, "");
    }
    // they go back to the chat they were written for, also when the person has moved on; what was typed since is kept after them
    const typed = box.get(id);
    if (!ok && typed.trim() !== t) {
      box.set(id, typed.trim() ? `${t} ${typed}` : t);
      if (quote && state.msg) state.msg.quote ??= quote;
      if (box.on(id)) focus = "field";
    }
    repaint();
  }

  /** Sends one kept message, and reads the chat again before it stops showing as "Sending". */
  async function post(e: Unsent): Promise<boolean> {
    // words from Home that did not get through go out the way they were first said, as a new question
    if (fromHome(e) && !e.replyTo) e.thread = homeSaid(await ctx.data.act("room.home.say", { text: e.text, key: e.key })).threadId;
    else {
      if (!e.thread) return false;
      const busy = state.view?.thread.id === e.thread ? atWork(state) : [];
      const r = (await ctx.data.act("room.send", { thread: e.thread, text: e.text, key: e.key, ...(e.replyTo ? { replyTo: e.replyTo } : {}), model: state.model, account: state.account })) as { ok?: boolean; message?: string };
      if (!r?.ok) return false;
      queued.sent(r.message, busy);
    }
    const tv = tidy.view(await ctx.data.get("room.thread", { thread: e.thread }).catch(() => null));
    if (alive && tv && state.view?.thread.id === e.thread) {
      forget(e.key);
      setView(tv);
      void brainAfterSaid(ctx.data, state, repaint);
    }
    return true;
  }

  /** What a reload or a weak line cut off goes out again; what is too old for that goes back into the box. */
  function catchUp(thread: string): void {
    if (!box.on(thread)) return;
    const late = new Set(unsent(thread, state.me).map((e) => e.text));
    // beside half-written words only what has just grown too old is new: the rest is in them already
    const old = takeOld(thread, state.me, ctx.now()).filter((t) => !state.draft || late.has(t));
    if (old.length) state.draft = [...old, state.draft].filter(Boolean).join(" ");
    const lost = lostFiles(thread, state.me);
    if (lost && !files.list().length) state.notice = `Choose ${lost} again. Only your words were kept.`;
    msg.finish();
    void resend(state.me, ctx.now(), post).then(() => alive && repaint());
  }

  /** The card or the failure line goes when it is answered or tried again: read the thread at once rather than at the next change. */
  async function reread(thread: string): Promise<void> {
    const v = await ctx.data.get("room.thread", { thread });
    // another chat was opened meanwhile: this one's messages do not go under its name
    if (!alive || state.view?.thread.id !== thread) return;
    setView(tidy.view(v));
    live.line();
    repaint();
  }

  /** Says, later, whether the person is still in the chat they are in now: what opens late does not open over another one. */
  function staying(): () => boolean {
    const id = state.view?.thread.id;
    return id && box.on(id) ? () => alive && box.on(id) : () => alive;
  }

  async function act1(name: string, data: Record<string, string>): Promise<void> {
  if (GROUP_PRESSES.has(name) && state.view) return groupPress(name, data, state, waiting(state), asks, state.view.thread.id, repaint).then((sent) => (sent && state.view ? reread(state.view.thread.id) : undefined));
  switch (name) {
    case "win":
      // Chat options is already closed here, so the window hears what was pressed and not the button
      return ctx.onAction({ type: "window", what: data["id"] ?? "" });
    case "chromeopen":
      // the menu is already closed here, so the button carries whose Chrome it is
      return data.id ? void ctx.onOpen({ kind: "work", id: data.id }) : undefined;
    case "findopen":
      state.pop = null;
      state.menu.open = false;
      focus = "find";
      return state.find ? repaint() : void find.open();
    case "job-on":
    case "job-test":
    case "job-open": {
      const job = state.view?.messages.find((m) => m.k === "job" && m.id === data["id"]);
      if (job?.k !== "job") return;
      await pressJob(ctx, job, name);
      return repaint();
    }
    case "day":
      return toDay(data["day"] ?? "");
    case "chapter":
      return chapters.jump(data["id"] ?? "");
    case "findclose":
      focus = "field";
      return find.close();
    case "findnext":
    case "findprev":
      return find.step(name === "findnext" ? 1 : -1);
    case "goal-start":
      return goals.start(data["id"] ?? "");
    case "pause":
    case "resume": {
      await ctx.data.act(name === "pause" ? "room.pause" : "room.resume", { project });
      await goals.again(project);
      return;
    }
    case "voice":
    case "huddle": {
      const v = state.view;
      if (v) ctx.onOpen({ kind: "huddle", id: v.thread.id, view: name });
      return;
    }
    case "menu": {
      if (state.head?.solo) return;
      state.menu.open = !state.menu.open;
      state.pop = null;
      if (state.menu.open) {
        state.menu.filter = "";
        state.menu.doneOpen = false;
        state.menu.sel = state.head?.thread.id ?? rows()[0] ?? null;
        const cur = state.threads.find((t) => t.id === state.menu.sel);
        if (cur?.status === "done") state.menu.doneOpen = true;
        focus = "filter";
      } else focus = "thread";
      return repaint();
    }
    case "beside": {
      const id = data["id"];
      const main = state.threads.some((t) => t.main && t.id === state.view?.thread.id);
      const other = state.threads.find((t) => t.id === id);
      // a thread under a message is not in the list, and opens beside the same way
      if (id && main && !other?.main && ctx.canBeside?.()) {
        // the chat stays where it is; a drop-down it was pressed in closes
        state.menu.open = false;
        repaint();
        return void ctx.onOpen({ kind: "chat", id, title: other?.name ?? "Thread", beside: true });
      }
      return room.act("thread", data);
    }
    case "thread":
      // a chat that is not one of this list's has its own address: the app goes there
      if (data["id"] && !state.threads.some((t) => t.id === data["id"])) return void ctx.onOpen({ kind: "chat", id: data["id"] });
      if (data["id"]) await open(data["id"]);
      return;
    case "thread-new": {
      const still = staying();
      const where = state.mate ? { lead: state.mate, solo: true } : { lead: state.composer?.lead, ...(state.project ? { real: true } : {}) };
      const r = (await ctx.data.act("room.thread.new", { project: state.project?.id ?? project, ...where })) as { thread: string };
      state.threads = await readThreads();
      return still() ? open(r.thread) : repaint();
    }
    case "continue": {
      const v = state.view;
      if (!v || !data["id"]) return;
      const still = staying();
      const r = (await ctx.data.act(state.project ? "room.thread.continue" : "room.thread.fork", { thread: v.thread.id, message: data["id"] })) as { thread: string };
      state.threads = await readThreads();
      return still() ? open(r.thread) : repaint();
    }
    case "earlier":
      return find.earlier();
    case "done":
      state.menu.doneOpen = !state.menu.doneOpen;
      return repaint();
    case "make-project":
      return making.press(data["kind"] ?? "");
    case "note":
      if (data["id"]) state.openNotes[data["id"]] = !state.openNotes[data["id"]];
      return repaint();
    case "unkeep":
      await undoKept(ctx.data, state, data["id"] ?? "");
      return repaint();
    case "askopen":
      state.openAsk = data["id"] ?? "";
      return repaint();
    case "askno":
      return refusal.start(data["id"] ?? "");
    case "askundo":
      return refusal.undo();
    case "unfold":
      if (data["id"]) (state.unfolded ??= {})[data["id"]] = true;
      return repaint();
    case "goal":
      return void ctx.onOpen({ kind: "goal", id: data["id"] ?? "", ...(data["view"] ? { view: data["view"] } : {}) });
    case "ai": {
      state.pop = null;
      repaint();
      const at = data["at"];
      const go = data["go"];
      if ((go === "replace_key" || go === "sign_in") && at)
        return void ctx.onOpen({ kind: "settings", id: "ai", at });
      return void ctx.onOpen({ kind: "settings", id: "ai" });
    }
    case "license":
      return void ctx.onOpen({ kind: "settings", view: "general" });
    case "voice-key":
      state.notice = null;
      repaint();
      if (!ctx.voiceSetup) return void ctx.onOpen({ kind: "settings", id: "ai" });
      if (await ctx.voiceSetup()) await talk.look();
      return;
    case "next-press":
      state.notice = null;
      repaint();
      if (data["go"] === "report") return openReportProblem();
      return void ctx.onOpen({ kind: "settings" });
    case "askowner": {
      const still = staying();
      const made = (await ctx.data.act("room.ask_person", { person: data["person"] })) as { thread: string };
      await ctx.data.act("room.send", { thread: made.thread, text: ASK_FOR_LICENSE });
      return still() ? void ctx.onOpen({ kind: "chat", id: made.thread }) : undefined;
    }
    case "send-offer":
      await asks.offered(data["id"] ?? "", data["keep"] === "1");
      return repaint();
    case "invited-done":
      delete state.links?.[data["id"] ?? ""];
      return repaint();
    case "cos-mark": {
      await ctx.data.act("room.look.mark", { idea: data["idea"], mark: data["mark"] });
      markChosen(state.openNotes, data["idea"] ?? "", data["mark"] ?? "");
      return repaint();
    }
    case "ask-again": {
      const v = state.view;
      if (!v) return;
      await ctx.data.act("room.ask-again", { rule: data["rule"] });
      return reread(v.thread.id);
    }
    case "post-take": {
      const v = state.view;
      if (!v) return;
      await ctx.data.act("room.post.take", { post: data["id"], on: data["on"] === "1" });
      return reread(v.thread.id);
    }
    case "answer": {
      const v = state.view;
      const ask = v?.messages.find((m) => m.k === "ask" && m.id === data["id"]);
      if (!v || ask?.k !== "ask") return;
      const held = await asks.answer(v.thread.id, ask, data["answer"] === "always" ? "always" : data["answer"] === "yes");
      if (!held) return reread(v.thread.id);
      state.notice = held;
      return repaint();
    }
    case "signopen": {
      const v = state.view;
      const ask = v?.messages.find((m) => m.k === "ask" && m.id === data["id"]);
      if (v && ask?.k === "ask") asks.signin(v.thread.id, ask, () => void reread(v.thread.id));
      return;
    }
    case "qaway": {
      const v = state.view;
      const ask = v?.messages.find((m) => m.k === "ask" && m.id === data["id"]);
      if (!v || ask?.k !== "ask") return;
      await asks.putAway(v.thread.id, ask);
      return reread(v.thread.id);
    }
    case "qaback": {
      const v = state.view;
      const ask = v?.messages.find((m) => m.k === "ask" && m.id === data["id"]);
      if (!v || ask?.k !== "ask") return;
      await asks.bringBack(ask);
      return reread(v.thread.id);
    }
    case "qpick":
    case "qsend": {
      if (data["id"]?.startsWith("full:")) return acct.pick(data["key"] ?? "");
      const v = state.view;
      const ask = v?.messages.find((m) => m.k === "ask" && m.id === data["id"]);
      if (!v || ask?.k !== "ask") return;
      const held = await asks.question(v.thread.id, ask, data["key"]);
      if (held) {
        state.notice = held;
        return repaint();
      }
      // a choice of several is only marked; an answer that went is read back
      return ask.q?.mode === "multi" && data["key"] !== undefined ? undefined : reread(v.thread.id);
    }
    case "onserver":
    case "allowchanges":
    case "untrash": {
      const v = state.view;
      const id = data["id"] ?? "";
      if (!v || state.retried?.includes(id)) return;
      state.retried = [...(state.retried ?? []), id];
      repaint();
      try {
        if (name === "onserver") await ctx.data.act("room.run_on_server", { thread: v.thread.id });
        else if (name === "allowchanges") await ctx.data.act("room.allow_changes", { change: data["change"] ?? "" });
        else for (const file of (data["files"] ?? "").split(",").filter(Boolean)) await ctx.data.act("room.untrash", { file });
      } catch (e) {
        state.retried = state.retried.filter((t) => t !== id);
        repaint();
        throw e;
      }
      return reread(v.thread.id);
    }
    case "way": {
      const v = state.view;
      const key = data["key"] ?? "";
      const turn = data["turn"] ?? "";
      if (!v) return;
      if (key === "open_vault") return void ctx.onOpen({ kind: "vault" });
      if (key === "set_space_key") return void ctx.onOpen({ kind: "settings", id: "ai" });
      if (key === "pick_model") {
        state.pop = null;
        return act1("pop", { kind: "ai" });
      }
      if (key === "turn_on_wsl") {
        const steps = data["steps"] ?? "";
        await ctx.copy?.(steps);
        state.notice = (ctx.copy ? "Copied the steps. " : "") + steps;
        return repaint();
      }
      if (key.startsWith("install:")) return act1("retry", { turn });
      if (state.retried?.includes(turn)) return;
      // the chat moves first, then the same reply runs there
      await ctx.data.act(key === "run_on_my_computer" ? "room.run_here" : "room.run_on_server", { thread: v.thread.id });
      return turn ? act1("retry", { turn }) : reread(v.thread.id);
    }
    // the sign-in is unlocked in the Vault
    case "unlock":
      return void ctx.onOpen({ kind: "vault" });
    case "retry": {
      const v = state.view;
      if (!v || !data["turn"]) return;
      const turn = data["turn"];
      if (state.retried?.includes(turn)) return;
      state.retried = [...(state.retried ?? []), turn];
      repaint();
      try {
        await ctx.data.act("room.retry", { thread: v.thread.id, turn });
        // a press the server dropped starts nothing and says nothing: the button comes back (while the agent is at work the card still says Trying again)
        ctx.later(20_000, () => {
          state.retried = state.retried?.filter((t) => t !== turn) ?? [];
          repaint();
        });
      } catch (e) {
        state.retried = state.retried.filter((t) => t !== turn);
        repaint();
        throw e;
      }
      return reread(v.thread.id);
    }
    case "send":
      return send(state.draft);
    case "pick-option":
      return pick(data["text"] ?? "");
    case "aside-keep":
      return aside.keep();
    case "aside-close":
      return aside.close();
    case "queued-now":
      return queued.now(data["id"] ?? "");
    case "send-now":
      return sendNow.now();
    case "queued-move":
      return sendNow.move(data["agent"]);
    case "queued-edit":
      return queued.edit(data["id"] ?? "");
    case "bg-stop": {
      const v = state.view;
      if (!v || !data["id"]) return;
      await ctx.data.act("room.running.stop", { run: data["id"] });
      return sendNow.reread(v.thread.id);
    }
    case "row-unfold":
      if (data["id"]) unfoldRow(state, data["id"]);
      return repaint();
    case "work-side":
      if (state.hosted) return state.hosted.toggle();
      setSide(state, !sideOpen(state));
      return repaint();
    case "show-beside":
      if (!data["id"]) return;
      if (state.crowded && !state.hosted) {
        state.notice = "Close the other window to see it beside this chat.";
        return repaint();
      }
      takeOffer(state, data["id"], data["title"] ?? "");
      setSide(state, true);
      return repaint();
    case "offer-away":
      if (data["id"]) state.offersAway?.set(data["id"], "1");
      return repaint();
    case "work-close":
      setSide(state, false);
      state.shown?.delete(state.view?.thread.id ?? "");
      delete state.workPage;
      return repaint();
    case "work-plan":
      state.workPage = "plan";
      return repaint();
    case "instrument":
      if (data["id"]) state.workPage = data["id"] as Instrument;
      return repaint();
    case "ctx-part": {
      const open = new Set(state.context?.open);
      const id = data["id"] ?? "";
      if (!open.delete(id)) open.add(id);
      state.context = { ...state.context, open: [...open] };
      return repaint();
    }
    case "ctx-fold": {
      const at = Number(data["id"]);
      state.context = { ...state.context, fold: state.context?.fold === at ? undefined : at };
      return repaint();
    }
    case "instrument-back":
      delete state.context;
      delete state.workPage;
      return repaint();
    case "work-stop":
    case "stop": {
      const v = state.view;
      if (!v) return;
      // read before the stop: what it changes may redraw the list first
      const helping = !!state.crew?.working;
      await ctx.data.act("room.stop", { thread: data["thread"] ?? v.thread.id, ...(data["agent"] ? { agent: data["agent"] } : {}) });
      if (data["thread"]) return;
      // a Stop that names nobody ends everything in this chat: helpers run in chats of their own and need their own stop
      if (!data["agent"] && !state.guest && helping) {
        await ctx.data.act("room.crew.stop", { thread: v.thread.id });
        const left = (await ctx.data.get("room.crew", { thread: v.thread.id }).catch(() => null)) as Crew | null;
        // another chat may be open by now: its own helpers stand
        if (state.view?.thread.id === v.thread.id) {
          state.crew = left;
          repaint();
        }
      }
      return queued.stopped(v, data["agent"]);
    }
    case "choose-effort":
      focus = "picker";
      return chooseEffort(ctx.data, state, data["effort"] ?? "", repaint);
    case "pop": {
      const k = data["kind"];
      if (k === "ai" || k === "lead" || k === "first-lead" || k === "mark") state.pop = state.pop === k ? null : k;
      if (state.pop === "mark") focus = "picker";
      if (state.pop !== "ai") return repaint();
      void readPlaces(ctx.data, state, repaint); // a computer can have gone off since
      focus = "picker";
      const asked = openAi(ctx.data, state, repaint);
      repaint();
      return asked;
    }
    case "choose": {
      // read before the menu closes: closing it forgets the other accounts' lists
      const others = state.ai?.lists[data["account"] ?? ""];
      state.pop = null; // closed at once: a second press cannot pick a second agent
      repaint();
      if (data["kind"] === "lead" && data["id"]) await chooseLead(ctx.data, state, data["id"]);
      if (data["kind"] === "first-lead" && data["id"]) await pickFirstLead(ctx.data, state, data["id"]);
      if (data["kind"] === "ask-lead") await askLead(ctx.data, state);
      if (data["kind"] === "add-absent") await absent.add();
      if (data["kind"] === "mark" && data["id"]) await chooseMark(ctx.data, state, data["id"]);
      if (data["kind"] === "runs") await choosePlace(ctx.data, state, { target: (data["target"] ?? "") as PlacePick, server: data["server"], device: data["device"] }, repaint);
      if (data["kind"] === "ai" && data["id"]) await chooseBrain(ctx.data, state, data["id"], data["account"] ?? "", others, repaint);
      if (data["kind"] === "lead" || data["kind"] === "first-lead") await Promise.all([readBrain(ctx.data, state, repaint), readFull(ctx.data, state, repaint)]);
      focus = "field";
      return repaint();
    }
    case "ai-open":
    case "ai-again":
      if (data["id"] === RUNS) {
        if (state.ai) state.ai.open = state.ai.open === RUNS ? state.account : RUNS;
        return repaint();
      }
      focus = "picker";
      return openAccount(ctx.data, state, data["id"] ?? "", repaint);
    case "allmodels":
      state.picker = { find: state.picker?.find ?? "", all: true };
      focus = "picker";
      return repaint();
    case "shorter": {
      const to = state.shorter;
      if (!to) return;
      state.shorter = null; // at once: a second press does not rename twice
      repaint();
      try {
        await ctx.data.act("room.rename", { id: to.id, name: to.to });
      } catch (e) {
        state.shorter = to;
        repaint();
        throw e;
      }
      // set here, not read again: the app's list of names is refreshed a moment after the rename
      const was = state.people.get(to.id);
      if (was) state.people = new Map(state.people).set(to.id, { ...was, name: to.to });
      return repaint();
    }
    case "compact":
      return compactNow(ctx.data, state, repaint);
    case "came-over":
      if (state.cameOver) state.cameOver.open = !state.cameOver.open;
      return repaint();
    case "go-on": {
      const still = staying();
      const thread = await goOnHere(ctx.data, state, data["id"] ?? "");
      if (!thread) return;
      state.threads = await readThreads();
      if (!still()) return repaint();
      return state.threads.some((t) => t.id === thread) ? open(thread) : void ctx.onOpen({ kind: "chat", id: thread });
    }
    case "side-threads":
    case "threads-archived":
    case "thread-archive":
    case "thread-back":
      return threadArchive({ state, act: (a, i) => ctx.data.act(a, i), repaint }, name, data["id"] ?? "");
    case "list-toggle":
      if (!state.sideFits) return;
      state.listOff = !state.listOff;
      if (state.listOff) listChoice.set(LIST, "off");
      else listChoice.delete(LIST);
      fitSide();
      state.fit = headFit(state.side ? width - SIDE_PX : width);
      return repaint();
    case "side-done":
      state.sideDone = !state.sideDone;
      return repaint();
    case "files": {
      const folder = state.project?.folderId;
      return void ctx.onOpen({ kind: "files", ...(folder ? { id: folder } : {}) });
    }
    case "automations":
      return void ctx.onOpen({ kind: "running", ...(initial.id ? { id: initial.id } : {}) });
    case "attach": {
      // the picker opens on the press itself, so it is asked for before anything is awaited
      const picking = files.pick();
      state.pop = null;
      repaint();
      return picking;
    }
    case "send-files":
      return send(state.draft);
    case "drop-file":
      return files.drop(Number(data["k"]));
    case "looklive":
      // watching is the Browser and terminal tab beside the chat; the sheet is only for signing in
      return void ctx.onOpen({ kind: "work", id: state.project?.id ?? String(data["agent"] ?? "") });
    case "open-ref": {
      const kind = opensAs(data["id"] ?? "");
      return kind ? void ctx.onOpen({ kind, id: data["id"] ?? "", ...(data["title"] ? { title: data["title"] } : {}) }) : undefined;
    }
    case "open-file":
      return void ctx.onOpen({ kind: "file", id: data["id"] ?? "" });
    case "open-chat-folder":
      return void ctx.onOpen({ kind: "files", id: data["id"] ?? "" });
    case "dismiss":
      if (state.menu.open || state.pop) {
        state.menu.open = false;
        state.pop = null;
        repaint();
      }
      return;
    default:
      return;
  }
  }

  /** A refused or failed action says why in plain words and changes nothing else. */
  const sentenceOf = (e: unknown): string => (e as { sentence?: string }).sentence ?? "That did not work.";

  const chat = createChatMenu({
    state,
    data: () => ctx.data,
    copy: () => ctx.copy,
    repaint,
    makeAgent: (id) => ctx.onOpen({ kind: "team", id: "new", view: `chat:${id}` }),
    export: (title, wanted) => exportChat({ state, data: () => ctx.data, repaint }, title, wanted, ctx.save ?? ((name, blob) => saveFile(document.body, name, blob, ctx.later)), ctx.now),
    reload: async () => {
      state.threads = await readThreads();
      // another chat is on its way: that one goes on opening
      const id = state.view?.thread.id;
      if (id && box.on(id)) await again.run(() => loadThread(id));
    },
    say: (sentence) => {
      state.notice = sentence;
      repaint();
    },
    gone: async () => {
      const was = state.view?.thread.id;
      const still = staying();
      state.threads = (await readThreads()).filter((t) => t.id !== was);
      if (!still()) return repaint(); // another chat was pressed meanwhile
      const next = pickInitial(state.threads, null);
      if (next) await open(next);
      else ctx.onOpen({ kind: "back" });
    },
  });
  const msg = createMsgActions({ state, ctx: () => ctx, repaint, focus: (f) => void (focus = f), key: () => globalThis.crypto.randomUUID(), takeBack: (id) => void room.act("queued-edit", { id }) });
  // a window that closes does not wait out the Undo; a request it cuts off is still written down and goes at the next open
  const page = globalThis as { addEventListener?: (n: string, f: () => void) => void; removeEventListener?: (n: string, f: () => void) => void };
  const refusal = createRefusal({
    state,
    now: () => ctx.now(),
    later: (ms, fn) => ctx.later(ms, fn),
    repaint: () => repaint(),
    send: async (thread, ask) => {
      const held = await asks.answer(thread, ask, false);
      if (held) state.notice = held;
      await reread(thread);
    },
  });
  const closing = (): void => (msg.flush(), refusal.flush());
  page.addEventListener?.("pagehide", closing);
  // back from Files the chat was never taken down, and a note may be gone
  const returned = (): void => void readFolderNotes(ctx.data, state, repaint);
  page.addEventListener?.("popstate", returned);
  const early = createEarly({ state, keep: () => box.keep(), send: (words, rest) => void send(words, rest), act: (name, data) => room.act(name, data), repaint: () => repaint() });
  /** Escape on the bar in front, as its cross does: only the person it waits for can. */
  const putFrontAway = (): void => {
    const ask = waiting(state).find((a) => a.id === barInFront(state, waiting(state)));
    if (ask && state.holds[holdOf(ask) ?? ""]?.mine) void room.act("qaway", { id: ask.id });
  };
  const roomKeys = createKeys({ state, rows, repaint, send: (t) => void send(t), stop: () => void room.act("stop"), asked: () => !!barInFront(state, waiting(state)), away: putFrontAway, open: (id) => void open(id), focus: (f) => void (focus = f) });

  /** What "/" offers in the box, by what fits now. */
  const actions = (): SlashAction[] => {
    if (state.guest || !state.view) return [];
    const working = !!(state.view.live ?? state.live) || !!state.crew?.working;
    return [
      { name: "Side question", hint: "Ask beside the chat", insert: "/btw " },
      { name: "Feedback", hint: "Tell us what to fix", insert: "/feedback " },
      ...(working ? [{ name: "Stop", hint: "Stop what is running", run: () => void room.act("stop") }] : [{ name: "Compact", hint: "Make room in this chat", run: () => void room.act("compact") }]),
      ...(state.project || state.mate ? [{ name: "New thread", hint: "Start another one", run: () => void room.act("thread-new") }] : []),
    ];
  };

  const room: Room = {
    state,
    actions,
    ready,
    tree: () => (state.guest ? forGuest(roomView(state), state.guest) : roomView(state)),
    takeFocus: () => {
      const f = focus;
      focus = null;
      return f;
    },
    takeSent: () => {
      const s = sent;
      sent = false;
      return s;
    },
    async copyContext(anchor) {
      const thread = state.head?.thread.id;
      if (!thread || state.guest) return;
      await copyContext({ anchor, copy: ctx.copy, later: (ms, fn) => ctx.later(ms, fn), page: async () => String((await ctx.data.get("room.brief", { thread })) ?? "") });
    },
    async act(name, data = {}) {
      if (state.guest && !guestMay(name, state.guest)) return;
      state.notice = null;
      state.sendFailed = false;
      state.failedNotice = null;
      // nothing to add to, choose or start until the chat is there
      if (state.opening && (name === "pop" || name === "thread-new")) {
        early.press(name, data);
        state.notice = OPENING;
        return repaint();
      }
      // the file window opens only inside a press, so it cannot be kept for later: it says why nothing opened
      if (state.opening && name === "attach") {
        state.notice = OPENING;
        return repaint();
      }
      if (read.act(name, data) || msg.act(name, data) || chat.act(name, data)) return;
      try {
        await act1(name, data);
      } catch (e) {
        state.notice = sentenceOf(e);
        repaint();
      }
    },
    input(which, value) {
      if (which.startsWith("own:")) {
        (state.typed ??= {})[which.slice(4)] = value;
        return false;
      }
      if (which.startsWith("secret:")) {
        takeSecret(state, which.slice(7), value);
        return false;
      }
      if (which === "edit") {
        msg.input(value);
        return false;
      }
      if (which === "find") {
        state.picker = { all: state.picker?.all ?? false, find: value };
        repaint();
        return true;
      }
      if (which === "cmname") {
        chat.input(value);
        return false;
      }
      if (which === "seek") {
        find.type(value);
        return false;
      }
      if (which === "filter") {
        state.menu.filter = value;
        state.menu.sel = rows()[0] ?? null;
        repaint();
        return true;
      }
      const before = state.draft.trim() !== "";
      if (!before && value.trim() && state.view && !state.guest) warm(state.view.thread.id);
      state.draft = value;
      talk.typed(value);
      box.keep();
      if (before && !value.trim() && state.view) letGo(state.view.thread.id, state.me);
      return before !== (value.trim() !== "");
    },
    talk,
    key(scope, key, mods) {
      if ((key === "Escape" && talk.cancel()) || chat.key(key, mods?.composing)) return true;
      if (sendNow.key(scope, key, mods)) return true;
      if (scope !== "seek" && msg.key(scope, key, mods)) return true;
      if (state.find && !mods?.composing) {
        if (scope === "seek" && key === "Enter") {
          find.step(mods?.shift ? -1 : 1);
          return true;
        }
        if (key === "Escape" && !state.pop && !state.menu.open) {
          focus = "field";
          find.close();
          return true;
        }
      }
      return scope !== "seek" && scope !== "edit" && roomKeys(scope, key, mods);
    },
    filesOver: () => (!state.view ? null : state.guest ? { words: NO_GUEST_FILES, ok: false } : { words: "Drop to add to this chat", ok: true }),
    filesSay: (sentence) => {
      state.notice = sentence;
      state.sendFailed = false;
      state.failedNotice = null;
      repaint();
    },
    addFiles: (chosen) => {
      if (!state.guest) return files.add(chosen);
      state.notice = NO_GUEST_FILES;
      repaint();
      return false;
    },
    say(text, more) {
      // files handed over from Home: they join this chat's row and go with their words, once the chat has opened
      if (more?.length) {
        if (state.guest) return false;
        void room.ready.then(() => {
          if (!files.add(more)) return;
          state.draft = text;
          return send(text);
        });
        return true;
      }
      if (!text.trim() || !state.view || !box.on(state.view.thread.id) || (state.guest && !guestMay("send", state.guest))) return false;
      void send(text, "", false, false);
      return true;
    },
    hint: () => placeholderFor(state),
    spot: ({ at, q }) => spot.want(at, q),
    async begin(way) {
      await room.ready;
      if (!alive || state.guest || !state.view) return;
      state.draft = startInBox(way, state.draft);
      focus = "field";
      repaint();
    },
    setCrowded(on) {
      if (!!state.crowded === on) return;
      state.crowded = on;
      repaint();
    },
    setWidth(w) {
      const fit = headFit(w);
      width = w;
      const was = [JSON.stringify(state.fit), state.side, state.compName].join();
      fitSide();
      state.fit = headFit(state.side ? w - SIDE_PX : w);
      if (was !== [JSON.stringify(state.fit), state.side, state.compName].join()) repaint();
    },
    setCtx(next) {
      // asked for the thread of last time again: the person may have gone to another one inside the room since
      const moved = next.view !== undefined;
      ctx = { ...ctx, ...next };
      if (moved || (next.id && next.id !== project)) early.drop();
      if (next.id && next.id !== project) {
        project = next.id;
        void room.ready.then(() => again.run(state.opening ? first : async () => {
          state.project = await loadProject(ctx.data, project);
          state.threads = await readThreads();
          const to = target() ?? (project.startsWith("c:") ? project.slice(2) : pickInitial(state.threads, null)) ?? undefined;
          box.show(to);
          if (to) await loadThread(to);
          void readCameOver(ctx.data, state, repaint);
        }));
      } else if (moved) {
        // the address moved inside this project: to a thread, or back to the project itself
        void room.ready.then(async () => {
          const known = (): boolean => !ctx.view || state.threads.some((t) => t.id === ctx.view);
          const here = (): boolean => !!state.view && box.on(target() ?? "");
          // pressed in the list, so already open or on its way
          if (!alive) return;
          // back on this chat from somewhere else, such as Files: a note may be gone by now
          if (known() && here()) return void readFolderNotes(ctx.data, state, repaint);
          // the first read has not come through: it reads the address again by itself
          if (state.opening) return again.run(first);
          await again.run(async () => {
            if (!known()) state.threads = await readThreads();
            const to = target();
            if (alive && to && !here()) await open(to);
          });
        });
      }
    },
    point: (ask) => asks.point(ask),
    destroy() {
      read.stop();
      page.removeEventListener?.("pagehide", closing);
      page.removeEventListener?.("popstate", returned);
      leave();
      box.leave();
      void leaving;
      alive = false;
      again.stop();
      asks.stop();
      goals.stop();
      unheld();
      unsaying();
      unwatchPeople?.();
      aside.stop();
      for (const u of unwatch) u();
      unwatch = [];
    },
  };
  return room;
}
