// Files on the new chat's box: chosen with the plus, shown above the box, and kept there until the message they go with is on the server.
import type { SurfaceCtx } from "../surface.ts";
import { PICKED } from "../../../../lib/choices.ts";
import { again, forget, isPress, replace, said } from "../outbox.ts";
import { letGo } from "../file-chips.ts";
import { pickedUp, takenAway } from "../upload-early.ts";
import { filesNotSent, NOT_SENT } from "../send-why.ts";
import { atWork } from "./queued.ts";
import type { RoomState } from "./view.ts";


export interface RoomFiles {
  /** The files waiting in the thread in front. */
  list(): File[];
  pick(): Promise<void>;
  /** Files pasted or dropped onto the chat. */
  add(chosen: File[]): boolean;
  drop(i: number): void;
  /** Sends the words and the waiting files as one message. Nothing leaves the box until the server has it. */
  send(text: string): Promise<void>;
}

export function createFiles(ctx: () => SurfaceCtx, state: RoomState, repaint: () => void, sent: (thread: string, message: string | undefined, busy: readonly string[]) => Promise<void>, key: () => string): RoomFiles {
  // the same words and files pressed again are the same request, so a lost answer does not post them twice
  const tried = new Map<string, { text: string; files: File[]; key: string }>();
  const list = (): File[] => (state.view ? (state.files[state.view.thread.id] ?? []) : []);
  return {
    list,
    add(chosen) {
      const thread = state.view?.thread.id;
      if (!thread) return false;
      state.files[thread] = [...(state.files[thread] ?? []), ...chosen];
      pickedUp(ctx(), chosen);
      repaint();
      return true;
    },
    async pick() {
      const thread = state.view?.thread.id;
      const chosen = thread ? await ctx().pickFile?.({ multiple: true }).catch(() => null) : null;
      if (!thread || !chosen?.length) return;
      state.files[thread] = [...(state.files[thread] ?? []), ...chosen];
      pickedUp(ctx(), chosen);
      repaint();
    },
    drop(i) {
      const v = state.view;
      if (!v || state.sending[v.thread.id]) return;
      takenAway(ctx(), list().slice(i, i + 1));
      letGo(list().slice(i, i + 1));
      state.files[v.thread.id] = list().filter((_, n) => n !== i);
      // the one that failed is gone: nothing is left to try again
      const up = state.upload[v.thread.id];
      if (up && !list().includes(up.files[up.stored] as File)) delete state.upload[v.thread.id];
      repaint();
    },
    async send(text) {
      const thread = state.view?.thread.id;
      const files = list();
      if (!thread || !files.length || state.sending[thread]) return;
      const t = text.trim();
      const last = tried.get(thread);
      const same = last && last.text === t && last.files.length === files.length && files.every((f, i) => f === last.files[i]);
      // after a reload the files are chosen again: by name and size they are the same request
      const mark = files.map((f) => `${f.name}:${f.size}`).join("/");
      const kept = again(state.me, thread, t);
      const mine = same ? last : { text: t, files, key: kept?.mark === mark ? kept.key : (isPress(state.me, thread, t) ? PICKED : "") + key() };
      tried.set(thread, mine);
      // the words are written down until the server has them; files cannot be, so their names are, to ask for them again
      replace({ key: mine.key, me: state.me, thread, text: t, at: ctx().now(), held: true, files: files.map((f) => f.name).join(", "), mark });
      const quote = state.msg?.quote?.thread === thread ? state.msg.quote : undefined;
      state.sending[thread] = true;
      const up = { files, stored: 0, failed: false, text: t, had: state.view ? said(state.view, state.me, t) : 0 };
      // the message is in the chat from this press on, so the box is free
      const cleared = state.draft.trim() === t;
      if (cleared) state.draft = "";
      state.upload[thread] = up;
      const onStored = (n: number): void => {
        up.stored = n;
        repaint();
      };
      state.notice = null;
      state.pop = null;
      repaint();
      let why = NOT_SENT;
      let ok = false;
      let message: string | undefined;
      const busy = atWork(state);
      try {
        const r = (await ctx().data.act("room.send", { thread, text: t, key: mine.key, files, onStored, ...(quote ? { replyTo: quote.id } : {}), model: state.model, account: state.account })) as { ok?: boolean; message?: string } | null;
        ok = !!r?.ok;
        message = r?.message;
      } catch (e) {
        why = filesNotSent(e);
      }
      if (!ok) {
        delete state.sending[thread];
        if (cleared && t && state.view?.thread.id === thread) state.draft = state.draft.trim() ? `${t} ${state.draft}` : t;
        up.failed = true;
        if (state.view?.thread.id === thread) state.notice = why;
        return repaint();
      }
      tried.delete(thread);
      // the server's copy is read in first, so the message never blinks out
      await sent(thread, message, busy);
      delete state.sending[thread];
      delete state.upload[thread];
      letGo(files);
      if (quote && state.msg?.quote === quote) delete state.msg.quote;
      forget(mine.key);
      state.files[thread] = (state.files[thread] ?? []).filter((f) => !files.includes(f));
      repaint();
    },
  };
}
