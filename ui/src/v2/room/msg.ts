// What a person does to one message: heart, reply, edit, delete with undo, forward, pin, make a task, copy. It changes the screen at once and tells the server;
// a refusal puts it back and says why in one line. msg-view.ts draws it.
import { withOlder } from "./find.ts";
import { doom, doomed, spare } from "../outbox.ts";
import { waiting } from "./queued.ts";
import { messageAddress } from "../message-link.ts";
import { refused } from "../forum/outbox.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { ForwardTarget, Message } from "./queries.ts";
import type { Focus } from "./room.ts";
import type { RoomState } from "./view.ts";

export interface MsgUi {
  /** the message whose "more" is open; `chats` is there while Forward is choosing (null until the list is back) */
  menu?: { id: string; chats?: ForwardTarget[] | null };
  /** `why`: it was saved and did not get through, so it is open again with the words still in it */
  edit?: { thread: string; id: string; text: string; why?: string };
  /** the message the box is answering */
  quote?: { thread: string; id: string };
  /** deleted here: with Undo until `sent`, then only hidden until the thread is read without it */
  gone: Record<string, { thread: string; sent: boolean }>;
}

/** How long Undo stays before the message is really deleted: the server cannot bring one back. */
export const UNDO_MS = 5000;

export interface MsgDeps {
  state: RoomState;
  ctx(): SurfaceCtx;
  repaint(): void;
  focus(f: Focus): void;
  key(): string;
  /** a message no agent has read yet: out of the chat, its words back in the box */
  takeBack(id: string): void;
}

export interface MsgActions {
  /** true when the press was a message's own and nothing else should answer it */
  act(name: string, data: Record<string, string>): boolean;
  input(value: string): void;
  key(scope: "field" | "filter" | "menu" | "edit", key: string, mods?: { shift?: boolean; composing?: boolean }): boolean;
  /** leaving the thread: what was waiting for Undo is deleted now, and nothing stays open */
  leave(): void;
  /** the window is closing: what waits for Undo is sent now */
  flush(): void;
  /** deletes an earlier page did not finish: hidden and sent now */
  finish(): void;
}

type Said = Extract<Message, { k: "m" }>;

export function createMsgActions(d: MsgDeps): MsgActions {
  const { state, repaint } = d;
  const ui = (): MsgUi => (state.msg ??= { gone: {} });
  const here = (): string => state.view?.thread.id ?? "";
  const find = (id: string): Said | undefined => withOlder(state.back?.thread === here() ? state.back : null, state.view?.messages ?? []).find((m): m is Said => m.k === "m" && m.id === id);

  const tell = (action: string, input: unknown, back: (why: string) => void, done = ""): void => {
    d.ctx().data.act(action, input).then(
      () => {
        if (done) (state.notice = done), repaint();
      },
      (e: unknown) => {
        const why = (e as { sentence?: string }).sentence ?? "That did not work.";
        state.notice = why;
        back(why);
        repaint();
      },
    );
  };

  function heart(m: Said): void {
    const had = (m.hearts ?? []).includes(state.me);
    const flip = (on: boolean): void => {
      // the thread may have been read again since the press: change the copy on screen now
      const now = find(m.id) ?? m;
      const others = (now.hearts ?? []).filter((x) => x !== state.me);
      now.hearts = on ? [...others, state.me] : others;
    };
    flip(!had);
    repaint();
    tell("room.message.heart", { thread: here(), message: m.id, remove: had }, () => flip(had));
  }

  function save(): void {
    const e = ui().edit;
    const m = e && find(e.id);
    const text = e?.text.trim();
    // emptied out: the box stays, deleting is its own button
    if (!e || !m || !text) return;
    delete ui().edit;
    d.focus("field");
    if (text === m.text) return repaint();
    const was = { text: m.text, edited: !!m.edited };
    m.text = text;
    m.edited = true;
    repaint();
    tell("room.message.edit", { thread: e.thread, message: e.id, text }, (why) => {
      Object.assign(find(e.id) ?? m, was);
      // the new words are not lost: the box opens again with them, unless another message is being edited by now
      if (ui().edit) return;
      ui().edit = { thread: e.thread, id: e.id, text, why };
      state.notice = "";
      if (here() === e.thread) d.focus("edit");
    });
  }

  function edit(m: Said): void {
    ui().edit = { thread: here(), id: m.id, text: m.text };
    d.focus("edit");
    repaint();
  }

  function send(id: string): void {
    const g = ui().gone[id];
    if (!g || g.sent) return;
    g.sent = true;
    d.ctx().data.act("room.message.delete", { thread: g.thread, message: id }).then(
      () => spare(id),
      (e: unknown) => {
        const no = refused(e);
        // not a refusal: it stays written down and goes again at the next open
        if (no) spare(id), delete ui().gone[id];
        state.notice = no ? ((e as { sentence?: string }).sentence ?? "That did not work.") : "Not deleted for others yet. It will be the next time you open Vyre.";
        repaint();
      },
    );
  }

  function remove(id: string): void {
    const waiting = { thread: here(), sent: false };
    ui().gone[id] = waiting;
    doom({ me: state.me, thread: waiting.thread, id });
    if (ui().quote?.id === id) delete ui().quote;
    repaint();
    d.ctx().later(UNDO_MS, () => {
      // undone and deleted again since: that press has its own wait
      if (ui().gone[id] !== waiting) return;
      send(id);
      repaint();
    });
  }

  async function forward(id: string): Promise<void> {
    ui().menu = { id, chats: null };
    repaint();
    const from = here();
    const all = (await d.ctx().data.get("room.forward_to", {}).catch(() => null)) as ForwardTarget[] | null;
    const menu = ui().menu;
    if (!menu || menu.id !== id || menu.chats === undefined) return;
    menu.chats = (all ?? []).filter((c) => c.id !== from);
    d.focus("menu");
    repaint();
  }

  const press: Record<string, (m: Said, data: Record<string, string>) => void> = {
    mcopy: (m) => void d.ctx().copy?.(m.text),
    msglink: (m) => {
      const link = messageAddress(here(), m.id);
      if (link) { void d.ctx().copy?.(link); state.notice = "Copied the link."; }
      else state.notice = "There is no address to give yet.";
    },
    heart,
    reply: (m) => {
      ui().quote = { thread: here(), id: m.id };
      d.focus("field");
    },
    msgmenu: (m) => {
      ui().menu = { id: m.id };
      d.focus("menu");
    },
    msgedit: edit,
    msgdel: (m) => remove(m.id),
    msgforward: (m) => void forward(m.id),
    msgsend: (m, data) => tell("room.message.forward", { thread: here(), message: m.id, to: data["to"], key: d.key() }, () => {}, `Forwarded to ${data["name"] ?? "that chat"}.`),
    msgpin: (m) => {
      const was = !!m.pinned;
      m.pinned = !was;
      tell(was ? "room.message.unpin" : "room.message.pin", { thread: here(), message: m.id }, () => void ((find(m.id) ?? m).pinned = was));
    },
    msgtask: (m) => tell("room.message.task", { thread: here(), message: m.id, key: d.key() }, () => {}, "Made a task from that message."),
  };

  return {
    act(name, data) {
      if (name === "editsave") return save(), true;
      if (name === "editcancel") return delete ui().edit, d.focus("field"), repaint(), true;
      if (name === "quotecancel") return delete ui().quote, d.focus("field"), repaint(), true;
      if (name === "msgundo") {
        const g = ui().gone;
        const id = data["id"] ?? Object.keys(g).filter((k) => !g[k]!.sent).pop();
        if (id && g[id] && !g[id].sent) spare(id), delete g[id];
        return repaint(), true;
      }
      const open = state.msg?.menu;
      // any press closes the menu, except the one that stays in it
      if (open && name !== "msgforward") delete ui().menu;
      const run = press[name];
      const m = run && find(data["id"] ?? "");
      if (!run || !m) {
        if (open) repaint();
        return false;
      }
      run(m, data);
      repaint();
      return true;
    },
    input(value) {
      const e = state.msg?.edit;
      if (e) e.text = value;
    },
    key(scope, key, mods = {}) {
      if (scope === "edit" && key === "Enter" && !mods.shift && !mods.composing) return save(), true;
      if (key === "Escape") {
        const u = state.msg;
        if (u?.menu) delete u.menu;
        else if (u?.edit) delete u.edit, d.focus("field");
        else if (scope === "field" && u?.quote && !state.pop) delete u.quote;
        else return false;
        return repaint(), true;
      }
      if (scope === "field" && key === "ArrowUp" && state.draft === "" && !mods.shift) {
        const mine = state.view?.messages.filter((m): m is Said => m.k === "m" && m.by === state.me && !state.msg?.gone[m.id]) ?? [];
        const last = mine[mine.length - 1];
        if (!last) return false;
        if (waiting(state).some((w) => w.id === last.id)) return d.takeBack(last.id), true;
        return edit(last), true;
      }
      return false;
    },
    leave() {
      const u = state.msg;
      if (!u) return;
      this.flush();
      delete u.menu;
      // one that did not get through waits in its chat
      if (!u.edit?.why) delete u.edit;
    },
    flush() {
      for (const id of Object.keys(state.msg?.gone ?? {})) send(id);
    },
    finish() {
      for (const x of doomed(state.me)) {
        ui().gone[x.id] ??= { thread: x.thread, sent: false };
        send(x.id);
      }
    },
  };
}
