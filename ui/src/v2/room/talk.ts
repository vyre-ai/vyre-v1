// Talking instead of typing: the words land in this chat's box and nothing is ever sent by itself. The listening is 1.0's engine (Composer/talk.ts); here is only when it runs and which chat its words belong to.
import { openWebMic, placed, startTalk } from "../../Composer/talk.ts";
import type { TalkDeps, TalkRun, TalkSession } from "../../Composer/talk.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Box } from "./box.ts";
import type { RoomState } from "./view.ts";

/** A press longer than this is a hold: letting go stops. A shorter one keeps listening until the next press. */
const HOLD_MS = 260;

/** Said when the microphone is pressed before anyone added a voice key. The button beside it opens the sheet that takes one. */
export const NO_VOICE = "Talk needs a voice key first.";

export interface RoomTalk {
  /** The pointer went down on the microphone, and came up again anywhere. */
  down(): void;
  up(): void;
  /** Pressed without a pointer: the keyboard. */
  press(): void;
  /** The person typed while it listens: their words stay, and what is said carries on after them. */
  typed(value: string): void;
  /** Escape: stops and takes back only what was said. False when it was not listening. */
  cancel(): boolean;
  /** Asks again whether a voice hears this person: a key was just added. */
  look(): Promise<unknown>;
  /** Stops at once and keeps the words: a send, another chat, the room closing. */
  stop(): void;
}

export interface TalkRoom {
  ctx(): SurfaceCtx;
  state: RoomState;
  box: Box;
  repaint(): void;
  /** New words are in the draft, or the level moved. Drawn without building the room again. */
  show(level?: number): void;
  /** It starts to listen: whatever makes sound stops, or the microphone would write that down too. */
  began(): void;
  /** Tests give a fake mic. */
  deps?: Partial<TalkDeps> | undefined;
}

const count = (s: string): number => s.split(/\s+/).filter(Boolean).length;

export function createRoomTalk(o: TalkRoom): RoomTalk {
  const { state } = o;
  let run: TalkRun | null = null;
  let turn = 0;
  let thread = "";
  let base = "";
  let heard = "";
  let skip = 0;
  let warm = false;
  let pressed: number | null = null;
  let session: string | undefined;
  state.talk = { can: false, on: false };

  // offered only where this app can reach a voice service and the person has a voice that hears
  if (o.ctx().speechSocket) void look();

  /** The same question where no answer counts as no voice: the microphone then stays as it is. */
  function look(): Promise<boolean> {
    return ask().catch(() => false);
  }

  /** Asks whether a voice hears this person, and shows the microphone to match. */
  async function ask(): Promise<boolean> {
    const is = await o.ctx().data.get("room.talk");
    if (run) return true;
    state.talk = { can: is === "on", on: false, unset: is === "unset" };
    o.repaint();
    return is === "on";
  }

  /** No key when the room opened. One may have been added since, so it asks again before it says so. */
  async function startUnset(): Promise<void> {
    const at = state.view?.thread.id;
    const can = await look();
    if (!at || !o.box.on(at)) return;
    if (can) return start();
    if (!state.talk?.unset) return;
    state.notice = NO_VOICE;
    o.repaint();
  }

  /** A closed session has its minutes counted. One the page could not close is closed by the server's own sweep. */
  const close = (sessionId: string | undefined): void => {
    if (sessionId) void o.ctx().data.act("room.talk.end", { sessionId }).catch(() => null);
  };
  const over = (can = true, unset = false): void => {
    turn++;
    run = null;
    close(session);
    session = undefined;
    state.talk = { can, on: false, unset };
    o.repaint();
  };
  const stop = (): void => {
    if (!run) return;
    run.cancel();
    over();
  };

  function start(): void {
    if (state.talk?.unset && !state.guest) return void startUnset();
    const v = state.view;
    const socket = o.ctx().speechSocket;
    if (run || !socket || !state.talk?.can || state.guest || !v || !o.box.on(v.thread.id)) return;
    o.began();
    const mine = ++turn;
    thread = v.thread.id;
    base = state.draft;
    heard = "";
    skip = 0;
    state.notice = null;
    state.talk = { can: true, on: true };
    const g = globalThis as { navigator?: { onLine?: boolean; platform?: string }; __TAURI__?: unknown };
    const deps: TalkDeps = {
      session: async () => {
        const got = (await o.ctx().data.act("room.talk.session", {})) as TalkSession & { sessionId?: string };
        if (mine !== turn) close(got.sessionId);
        else session = got.sessionId;
        return got;
      },
      openMic: (on) => openWebMic(on),
      openSocket: socket,
      online: () => g.navigator?.onLine !== false,
      now: () => o.ctx().now(),
      later: (fn, ms) => o.ctx().later(ms, fn),
      shell: !g.__TAURI__ ? "web" : /^win/i.test(g.navigator?.platform ?? "") ? "windows" : "mac",
      ...o.deps,
    };
    const mineStill = (): boolean => mine === turn;
    run = startTalk(
      deps,
      {
        words(all) {
          if (!mineStill()) return;
          // the box went to another chat: these words are not for it
          if (!o.box.on(thread)) return stop();
          heard = all;
          state.draft = placed({ before: base, after: "" }, all.split(/\s+/).filter(Boolean).slice(skip).join(" ")).text;
          o.box.keep();
          o.show();
        },
        level: (value) => void (mineStill() && o.show(value)),
        listening: () => void (warm = true),
        ended: () => void (mineStill() && over()),
        failed(line) {
          if (!mineStill()) return;
          warm = false;
          state.notice = line;
          over();
        },
        off(line) {
          if (!mineStill()) return;
          state.notice = line;
          over(false);
        },
        needsKey() {
          if (!mineStill()) return;
          state.notice = NO_VOICE;
          over(false, true);
        },
      },
      { warm },
    );
    o.repaint();
  }

  return {
    down() {
      if (run) {
        pressed = null;
        return run.stop();
      }
      pressed = o.ctx().now();
      start();
    },
    up() {
      if (pressed !== null && o.ctx().now() - pressed >= HOLD_MS) run?.stop();
      pressed = null;
    },
    press: () => (run ? run.stop() : start()),
    typed(value) {
      if (!run) return;
      base = value;
      skip = count(heard);
    },
    cancel() {
      if (!run) return false;
      if (o.box.on(thread)) {
        state.draft = base;
        o.box.keep();
      }
      stop();
      return true;
    },
    look,
    stop,
  };
}
