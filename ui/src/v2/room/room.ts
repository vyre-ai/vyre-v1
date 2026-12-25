// The room's behaviour, with no document in it: state in, trees out, presses and keys in. `mount` (index.ts) is the thin layer that draws the trees.
import { ASK_FOR_LICENSE } from "../../../../lib/words/license-ask.ts";
import { createFiles } from "./attach.ts";
import { createBox } from "./box.ts";
import { createGoals } from "./start.ts";
import { copyContext } from "../copy-context.ts";
import { createAsks } from "./asks.ts";
import { watchThread } from "./watches.ts";
import { createKeys } from "./keys.ts";
import { askLead, pickFirstLead } from "./unled.ts";
import { createAbsent } from "./absent.ts";
import { chooseLead, loadProject, mainRow, plainComposer, plainHead, threadsQuery, withMain } from "./project-data.ts";
import { SIDE_AT, SIDE_PX } from "./side.ts";
import { createTidy } from "./tidy.ts";
import { composerShowsName, groupThreads, headFit, pickInitial, rowOrder, viewSig } from "./model.ts";
import type { Composer, RoomHead, Thread, ThreadView } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";
import { readPeople } from "./people.ts";
import { createAgain, troubleOf } from "./again.ts";
import { forGuest, guestMay } from "./guest.ts";
import type { GuestLevel } from "./guest.ts";
import { createChatMenu } from "./chatmenu.ts";
import { chooseBrain, readBrain } from "./brain.ts";
import { createLive } from "./turns.ts";
import {
  alsoIn,
  CANNOT_KEEP,
  deliver,
  forget,
  keep,
  keyFor,
  letGo,
  lostFiles,
  onItsWay,
  resend,
  said,
  takeOld,
  unsent,
} from "../outbox.ts";
import type { Unsent } from "../outbox.ts";
import { createMsgActions } from "./msg.ts";
import { firstName, placeholderFor, roomView } from "./view.ts";
import type { RoomState } from "./view.ts";
import type { VNode } from "./vnode.ts";

export type Focus = "filter" | "field" | "thread" | "edit" | null;

export interface Room {
  state: RoomState;
  tree(): VNode;
  ready: Promise<void>;
  /** where the mount should put the cursor after the next paint, once */
  takeFocus(): Focus;
  act(name: string, data?: Record<string, string>): Promise<void>;
  /** "Copy context": the page of the chat now showing, onto the clipboard */
  copyContext(anchor: HTMLElement): Promise<void>;
  input(which: "field" | "filter" | "cmname" | "edit" | `own:${string}`, value: string): boolean;
  key(
    scope: "field" | "filter" | "menu" | "edit",
    key: string,
    mods?: { shift?: boolean; composing?: boolean },
  ): boolean;
  say(text: string, more?: File[]): boolean;
  hint(): string;
  setWidth(w: number): void;
  setCtx(next: Partial<SurfaceCtx>): void;
  destroy(): void;
}

const OPENING = "The chat is still opening.";

export function createRoom(initial: SurfaceCtx, paint: () => void): Room {
  let ctx = initial;
  let project = initial.id ?? "calls";
  let alive = true;
  let focus: Focus = null;
  let unwatch: (() => void)[] = [];
  let leaving: Promise<unknown> = Promise.resolve();
  let gen = 0;

  const state: RoomState = {
    chat: null,
    me: "",
    people: new Map(),
    head: null,
    threads: [],
    view: null,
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
    notice: null,
    pause: null,
    own: project,
    live: null,
    holds: {},
    checking: {},
    model: "",
    account: "",
    project: null,
    side: false,
    sideDone: false,
  };
  let width = 900;
  // a host that opens each chat as a new room hands in where half-written messages are kept
  const box = createBox(state, initial.drafts ?? new Map());

  const repaint = (): void => {
    state.now = ctx.now();
    if (alive) paint();
  };
  const rows = (): string[] =>
    rowOrder(
      groupThreads(state.threads, state.menu.filter),
      state.menu.doneOpen ||
        (state.menu.filter.trim() !== "" && groupThreads(state.threads, state.menu.filter).done.length > 0),
    );

  /** Does the list stand beside the chat: a project, or chats of one, in a wide enough window. */
  function fitSide(): void {
    state.side = width >= SIDE_AT && !project.startsWith("c:");
    state.compName = composerShowsName(state.side ? width - SIDE_PX : width);
  }
  const listQuery = () => threadsQuery(state.project, project, ctx.now());
  async function readThreads(): Promise<Thread[]> {
    const q = listQuery();
    // a guest may open a chat they are in but may not list chats: the one asked for is read alone
    const listed = state.guest
      ? await ctx.data.get("room.row", { thread: project.slice(2) }).then(
          (t) => [t],
          () => [],
        )
      : await ctx.data.get(q.name, q.input);
    return tidy.threads(withMain(state.project, listed));
  }

  function tellNeeds(): void {
    ctx.onAction({ type: "needs", count: state.threads.filter((t) => t.status === "needs").length });
  }

  const tidy = createTidy(state, () => ctx.now());
  /** Takes a thread's view, and reads what each held approval in it asks (once per task). */
  const asks = createAsks(
    ctx,
    state,
    (id) => firstName(state, id),
    () => repaint(),
    () => alive,
  );
  const goals = createGoals(
    ctx,
    state,
    project,
    () => repaint(),
    () => alive,
  );
  const absent = createAbsent(
    ctx,
    state,
    () => repaint(),
    () => alive,
  );
  const setView = (v: ThreadView | null): void => {
    state.view = v;
    // a guest answers no request and starts no goal, so neither is asked for
    if (state.guest) return;
    asks.read(v);
    goals.read(v);
    absent.read(v);
  };
  /** The live line (turns.ts): the words a turn has written so far, else who is writing and what it is on. */
  const live = createLive(
    (id) => firstName(state, id),
    (l) => ((state.live = l), repaint()),
    (thread) =>
      // the saved message is read again at once rather than at the next change
      void ctx.data.get("room.thread", { thread }).then((v) => {
        const tv = alive && state.view?.thread.id === thread ? tidy.view(v) : null;
        if (tv) {
          setView(tv);
          live.line();
          repaint();
        }
      }),
  );

  /** Vyre did not answer: nothing of another chat stays under the sentence. Said once, not at every try. */
  const again = createAgain(
    (ms, fn) => ctx.later(ms, fn),
    (why) => {
      if (state.lost === why && !state.view) return;
      [state.view, state.head, state.gone, state.lost] = [null, null, false, why];
      repaint();
    },
  );
  let unwatchPeople: (() => void) | undefined;

  async function loadThread(id: string): Promise<void> {
    const my = ++gen;
    state.live = null;
    live.reset();
    for (const u of unwatch) u();
    unwatch = [];
    const read = await Promise.all([
      ctx.data.get("room.head", { project, thread: id }),
      ctx.data.get("room.thread", { thread: id }),
    ]).catch((e: unknown) => {
      if (alive && my === gen && troubleOf(e) !== null) throw e;
      return null;
    });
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
    const row = state.threads.find((t) => t.id === id);
    state.head =
      (head as RoomHead | null) ??
      (state.view || row ? plainHead(state.project, project, row ?? (state.view as ThreadView).thread) : null);
    state.menu.open = false;
    state.pop = null;
    if (state.project && state.composer) state.composer = { ...state.composer, lead: row?.lead || state.project.lead };
    if (state.composer) state.composer = { ...state.composer, models: [], accounts: [] };
    void readBrain(ctx.data, state, repaint);
    unwatch.push(
      ...watchThread(ctx, listQuery(), id, () => alive && my === gen, {
        frame: (f) => live.frame(f, id),
        live: (t) =>
          live.read(
            t ? { by: t.by, text: firstName(state, t.by) + " is writing" + (t.text ? ": " + t.text : "") } : null,
          ),
        view: (v) => {
          const tv = tidy.view(v);
          // a re-read that found nothing new does not redraw
          if (tv && viewSig(tv) !== viewSig(state.view)) {
            setView(tv);
            live.line();
            repaint();
          }
        },
        threads: (v) => {
          state.threads = tidy.threads(withMain(state.project, v));
          tellNeeds();
          void ctx.data.get("room.head", { project, thread: id }).then((hd) => {
            const r = state.threads.find((t) => t.id === id);
            if (alive && my === gen)
              ((state.head = (hd as RoomHead | null) ?? (r ? plainHead(state.project, project, r) : state.head)),
                repaint());
          });
        },
      }),
    );
    if (state.guest) watchLevel(id, my);
    // the shell names the window by this: the chat's name, never its id
    ctx.onAction({ type: "thread", id, title: state.view?.thread.name ?? "" });
    repaint();
  }

  /** Follows what a guest may do here. Taken out, the chat closes; let back in, it is read again from the start. */
  function watchLevel(id: string, my: number): void {
    let out = false;
    const on = (l: unknown): void => {
      if (!alive || my !== gen) return;
      if (out && l !== "none")
        return void again.run(async () => ((state.threads = await readThreads()), loadThread(id)));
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

  /** Leaving a thread clears its "Since you were here" line for next time. */
  function leave(): void {
    msg.leave();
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
    await again.run(async () => {
      await loadThread(id);
      catchUp(id);
    });
    // only for the press itself: a chat that opens later by itself does not take the cursor from where you are
    focus = "field";
    repaint();
  }

  /** The chat the address names, or else the one this project opens on. */
  const target = (): string | undefined =>
    state.threads.find((t) => t.id === ctx.view)?.id ?? (state.project && mainRow(state.project)?.id) ?? undefined;

  const first = async (): Promise<void> => {
    fitSide();
    const [info, composer, last] = await Promise.all([
      loadProject(ctx.data, project),
      ctx.data.get("room.composer", { project }),
      ctx.data.get("room.last", { project }),
    ]);
    state.project = info;
    goals.read(state.view);
    const who = await readPeople(ctx.data, project);
    ({ people: state.people, me: state.me } = who);
    if (!alive) return;
    if (who.guest) {
      state.guest = "asking";
      // a guest is told names only of who shares a chat with them: let back in, the names come after the chat
      unwatchPeople ??= ctx.data.watch(
        "session.principals",
        {},
        () => void readPeople(ctx.data, project).then((p) => ((state.people = p.people), repaint())),
      );
    }
    state.threads = await readThreads();
    if (!alive) return;
    const c = composer as Composer | null;
    state.composer = c ?? plainComposer(state, info, project);
    // a guest is not told which agent answers: they write to the chat
    if (state.guest) state.composer = { ...state.composer, lead: "" };
    state.model = state.composer.model;
    state.account = state.composer.account;
    // the frame names a thread of the address in the view; a host that opens the room alone says "thread:<id>"
    const asked = (ctx.start ?? []).find((t) => t.startsWith("thread:"))?.slice(7) ?? ctx.view;
    // a chat that belongs to no project is opened alone, as "c:<thread>"
    // a project opens on its main chat: you never have to think about where to write
    const main = info ? mainRow(info)?.id : undefined;
    const start =
      asked && state.threads.some((t) => t.id === asked)
        ? asked
        : project.startsWith("c:")
          ? project.slice(2)
          : (main ?? pickInitial(state.threads, (last as string | null) ?? null));
    tellNeeds();
    // at a later try the sentence is already on the page: it is not read out again
    if (!state.lost) repaint();
    if (start) {
      box.show(start);
      await loadThread(start);
      catchUp(start);
      // nobody has written here yet (a new agent's chat): the next thing you do is type
      if (!state.guest && state.view && !state.view.messages.some((m) => m.k === "m")) focus = "field";
    }
    state.opening = false;
    if (state.notice === OPENING) state.notice = null;
    repaint();
  };
  const ready = again.run(first).catch((e: unknown) => {
    // a first read that failed is said: it must not read as still opening
    state.opening = false;
    state.notice = "This did not open. Reload to try again.";
    repaint();
    throw e;
  });

  const files = createFiles(
    () => ctx,
    state,
    () => repaint(),
    async (thread) => {
      const tv = tidy.view(await ctx.data.get("room.thread", { thread }).catch(() => null));
      if (alive && tv && state.view?.thread.id === thread) setView(tv);
    },
    () => globalThis.crypto.randomUUID(),
  );

  async function send(text: string): Promise<void> {
    const t = text.trim();
    const v = state.view;
    if (state.guest && !guestMay("send", state.guest)) return;
    // while another chat is still opening, the box already holds that chat's words
    const here = v && box.on(v.thread.id) ? v : null;
    if (here && files.list().length) return files.send(t);
    // pressed before the chat is there: the words stay in the box
    if (t && !here && (state.opening || v)) {
      state.notice = OPENING;
      return repaint();
    }
    if (!t || !here) return;
    const id = here.thread.id;
    const quote = state.msg?.quote?.thread === id ? state.msg.quote : undefined;
    const e: Unsent = {
      key: keyFor(state.me, id, t),
      me: state.me,
      thread: id,
      text: t,
      at: ctx.now(),
      had: said(here, state.me, t),
      ...alsoIn(state.me, id, t),
      ...(quote ? { replyTo: quote.id } : {}),
    };
    // words this browser cannot keep stay in the box until the server has them
    const safe = keep(e);
    if (!safe && onItsWay(e)) return forget(e.key);
    state.draft = safe ? "" : t;
    if (!safe) state.notice = CANNOT_KEEP;
    state.pop = null;
    if (quote) delete state.msg!.quote;
    let ok = false;
    try {
      const going = deliver(e, post);
      repaint();
      ok = await going;
    } catch {
      ok = false;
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
    if (!e.thread) return false;
    const r = (await ctx.data.act("room.send", {
      thread: e.thread,
      text: e.text,
      key: e.key,
      ...(e.replyTo ? { replyTo: e.replyTo } : {}),
      model: state.model,
      account: state.account,
    })) as { ok?: boolean };
    if (!r?.ok) return false;
    const tv = tidy.view(await ctx.data.get("room.thread", { thread: e.thread }).catch(() => null));
    if (alive && tv && state.view?.thread.id === e.thread) {
      forget(e.key);
      setView(tv);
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
    setView(tidy.view(await ctx.data.get("room.thread", { thread })));
    live.line();
    repaint();
  }

  async function act1(name: string, data: Record<string, string>): Promise<void> {
    switch (name) {
      case "goal-start":
        return goals.start(data["id"] ?? "");
      case "pause":
      case "resume": {
        await ctx.data.act(name === "pause" ? "room.pause" : "room.resume", { project });
        await goals.again(project);
        return;
      }
      case "huddle": {
        const v = state.view;
        if (v) ctx.onOpen({ kind: "huddle", id: v.thread.id, view: "huddle" });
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
      case "thread":
        // a chat that is not one of this list's has its own address: the app goes there
        if (data["id"] && !state.threads.some((t) => t.id === data["id"]))
          return ctx.onOpen({ kind: "chat", id: data["id"] });
        if (data["id"]) await open(data["id"]);
        return;
      case "thread-new": {
        const r = (await ctx.data.act("room.thread.new", {
          project: state.project?.id ?? project,
          lead: state.composer?.lead,
          ...(state.project ? { real: true } : {}),
        })) as { thread: string };
        state.threads = await readThreads();
        await open(r.thread);
        return;
      }
      case "continue": {
        const v = state.view;
        if (!v || !data["id"]) return;
        const r = (await ctx.data.act(state.project ? "room.thread.continue" : "room.thread.fork", {
          thread: v.thread.id,
          message: data["id"],
        })) as { thread: string };
        state.threads = await readThreads();
        await open(r.thread);
        return;
      }
      case "done":
        state.menu.doneOpen = !state.menu.doneOpen;
        return repaint();
      case "note":
        if (data["id"]) state.openNotes[data["id"]] = !state.openNotes[data["id"]];
        return repaint();
      case "unfold":
        if (data["id"]) (state.unfolded ??= {})[data["id"]] = true;
        return repaint();
      case "goal":
        return ctx.onOpen({ kind: "goal", id: data["id"] ?? "", ...(data["view"] ? { view: data["view"] } : {}) });
      case "ai":
        return ctx.onOpen({ kind: "sys", id: "ai" });
      case "license":
        return ctx.onOpen({ kind: "settings", view: "general" });
      case "askowner": {
        const made = (await ctx.data.act("room.ask_person", { person: data["person"] })) as { thread: string };
        await ctx.data.act("room.send", { thread: made.thread, text: ASK_FOR_LICENSE });
        return ctx.onOpen({ kind: "chat", id: made.thread });
      }
      case "answer": {
        const v = state.view;
        const ask = v?.messages.find((m) => m.k === "ask" && m.id === data["id"]);
        if (!v || ask?.k !== "ask") return;
        const held = await asks.answer(v.thread.id, ask, data["answer"] === "yes");
        if (!held) return reread(v.thread.id);
        state.notice = held;
        return repaint();
      }
      case "qpick":
      case "qsend": {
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
      case "retry": {
        const v = state.view;
        if (!v || !data["turn"]) return;
        await ctx.data.act("room.retry", { thread: v.thread.id, turn: data["turn"] });
        return reread(v.thread.id);
      }
      case "send":
        return send(state.draft);
      case "stop": {
        const v = state.view;
        if (v) await ctx.data.act("room.stop", { thread: v.thread.id });
        return;
      }
      case "pop": {
        const k = data["kind"];
        if (k === "model" || k === "account" || k === "plus" || k === "lead" || k === "first-lead")
          state.pop = state.pop === k ? null : k;
        return repaint();
      }
      case "choose":
        state.pop = null; // closed at once: a second press cannot pick a second agent
        repaint();
        if (data["kind"] === "lead" && data["id"]) await chooseLead(ctx.data, state, data["id"]);
        if (data["kind"] === "first-lead" && data["id"]) await pickFirstLead(ctx.data, state, data["id"]);
        if (data["kind"] === "ask-lead") await askLead(ctx.data, state);
        if (data["kind"] === "add-absent") await absent.add();
        if ((data["kind"] === "model" || data["kind"] === "account") && data["id"])
          await chooseBrain(ctx.data, state, data["kind"], data["id"], repaint);
        if (data["kind"] === "lead") await readBrain(ctx.data, state, repaint);
        focus = "field";
        return repaint();
      case "side-done":
        state.sideDone = !state.sideDone;
        return repaint();
      case "files": {
        const folder = state.project?.folderId;
        return ctx.onOpen({ kind: "files", ...(folder ? { id: folder } : {}) });
      }
      case "automations":
        return ctx.onOpen({ kind: "running", ...(initial.id ? { id: initial.id } : {}) });
      case "attach": {
        // the picker opens on the press itself, so it is asked for before anything is awaited
        const picking = files.pick();
        state.pop = null;
        repaint();
        return picking;
      }
      case "drop-file":
        return files.drop(Number(data["k"]));
      case "open-file":
        return ctx.onOpen({ kind: "file", id: data["id"] ?? "" });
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
    repaint,
    reload: async () => {
      state.threads = await readThreads();
      // another chat is on its way: that one goes on opening
      const id = state.view?.thread.id;
      if (id && box.on(id)) await again.run(() => loadThread(id));
    },
    gone: async () => {
      const was = state.view?.thread.id;
      state.threads = (await readThreads()).filter((t) => t.id !== was);
      const next = pickInitial(state.threads, null);
      if (next) await open(next);
      else ctx.onOpen({ kind: "back" });
    },
  });
  const msg = createMsgActions({
    state,
    ctx: () => ctx,
    repaint,
    focus: (f) => void (focus = f),
    key: () => globalThis.crypto.randomUUID(),
  });
  // a window that closes does not wait out the Undo; a request it cuts off is still written down and goes at the next open
  const page = globalThis as {
    addEventListener?: (n: string, f: () => void) => void;
    removeEventListener?: (n: string, f: () => void) => void;
  };
  const closing = (): void => msg.flush();
  page.addEventListener?.("pagehide", closing);
  const roomKeys = createKeys({
    state,
    rows,
    repaint,
    send: (t) => void send(t),
    open: (id) => void open(id),
    focus: (f) => void (focus = f),
  });

  const room: Room = {
    state,
    ready,
    tree: () => (state.guest ? forGuest(roomView(state), state.guest) : roomView(state)),
    takeFocus: () => {
      const f = focus;
      focus = null;
      return f;
    },
    async copyContext(anchor) {
      const thread = state.head?.thread.id;
      if (!thread || state.guest) return;
      await copyContext({
        anchor,
        copy: ctx.copy,
        later: (ms, fn) => ctx.later(ms, fn),
        page: async () => String((await ctx.data.get("room.brief", { thread })) ?? ""),
      });
    },
    async act(name, data = {}) {
      if (state.guest && !guestMay(name, state.guest)) return;
      state.notice = null;
      // nothing to add to, choose or start until the chat is there
      if (state.opening && (name === "pop" || name === "thread-new")) {
        state.notice = OPENING;
        return repaint();
      }
      if (msg.act(name, data) || chat.act(name, data)) return;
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
      if (which === "edit") {
        msg.input(value);
        return false;
      }
      if (which === "cmname") {
        chat.input(value);
        return false;
      }
      if (which === "filter") {
        state.menu.filter = value;
        state.menu.sel = rows()[0] ?? null;
        repaint();
        return true;
      }
      const before = state.draft.trim() !== "";
      state.draft = value;
      if (before && !value.trim() && state.view) letGo(state.view.thread.id, state.me);
      return before !== (value.trim() !== "");
    },
    key: (scope, key, mods) =>
      chat.key(key) || msg.key(scope, key, mods) || (scope !== "edit" && roomKeys(scope, key, mods)),
    say(text, more) {
      // words alone: files are chosen on the room's own box, and are never taken here and dropped
      if (
        more?.length ||
        !text.trim() ||
        !state.view ||
        !box.on(state.view.thread.id) ||
        (state.guest && !guestMay("send", state.guest))
      )
        return false;
      void send(text);
      return true;
    },
    hint: () => placeholderFor(state),
    setWidth(w) {
      const fit = headFit(w);
      width = w;
      const was = [JSON.stringify(state.fit), state.side, state.compName].join();
      fitSide();
      state.fit = headFit(state.side ? w - SIDE_PX : w);
      if (was !== [JSON.stringify(state.fit), state.side, state.compName].join()) repaint();
    },
    setCtx(next) {
      const moved = next.view !== undefined && next.view !== ctx.view;
      ctx = { ...ctx, ...next };
      if (next.id && next.id !== project) {
        project = next.id;
        void room.ready.then(() =>
          again.run(
            state.opening
              ? first
              : async () => {
                  state.project = await loadProject(ctx.data, project);
                  state.threads = await readThreads();
                  const to = target() ?? pickInitial(state.threads, null) ?? undefined;
                  box.show(to);
                  if (to) await loadThread(to);
                },
          ),
        );
      } else if (moved) {
        // the address moved inside this project: to a thread, or back to the project itself
        void room.ready.then(async () => {
          const known = (): boolean => !ctx.view || state.threads.some((t) => t.id === ctx.view);
          const here = (): boolean => !!state.view && box.on(target() ?? "");
          // pressed in the list, so already open or on its way
          if (!alive || (known() && here())) return;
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
    destroy() {
      page.removeEventListener?.("pagehide", closing);
      leave();
      box.leave();
      void leaving;
      alive = false;
      again.stop();
      asks.stop();
      goals.stop();
      unwatchPeople?.();
      for (const u of unwatch) u();
      unwatch = [];
    },
  };
  return room;
}
