// A side question ("/btw ..."): asked beside the chat, answered in a quiet card above the box. The agent at work there never sees it, unless it is kept.
import type { SurfaceCtx } from "../surface.ts";
import type { RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { mdNodes } from "../md.ts";

export interface Aside {
  chat: string;
  /** set when the server has taken the question */
  id?: string;
  question: string;
  answer?: string;
  /** the agent's turn failed: there will be no answer */
  failed?: boolean;
}

/** The question of "/btw what is left", or null for an ordinary message. */
export const sideQuestion = (text: string): string | null => /^\/btw\s+(\S[\s\S]*)$/.exec(text.trim())?.[1] ?? null;

export function asideView(s: RoomState): VNode | null {
  const a = s.aside;
  if (!a || a.chat !== s.view?.thread.id) return null;
  return h(
    "div",
    { cls: "rm-aside", attrs: { role: "status", "aria-label": "Side question" } },
    h("div", { cls: "q" }, a.question),
    a.answer ? h("div", { cls: "md" }, mdNodes(a.answer)) : h("div", { cls: "wait" }, a.failed ? "This got no answer. Close it and ask again." : "Looking\u2026"),
    h(
      "div",
      { cls: "prb" },
      a.answer ? h("button", { cls: "undo", act: "aside-keep", attrs: { type: "button", title: "Put it in the chat for everyone" } }, "Keep") : null,
      h("button", { cls: "undo", act: "aside-close", attrs: { type: "button" } }, "Close"),
    ),
  );
}

export interface AsideDeps {
  ctx(): SurfaceCtx;
  state: RoomState;
  key(): string;
  repaint(): void;
  alive(): boolean;
}

export function createAside(d: AsideDeps, pollMs: number) {
  const { state } = d;
  let off: (() => void)[] = [];
  const stop = (): void => {
    for (const u of off) u();
    off = [];
  };
  const heard = (a: Aside, v: unknown): void => {
    const { answer, failed } = (v ?? {}) as { answer?: string; failed?: boolean };
    if (!d.alive() || state.aside !== a) return;
    if (answer ? answer === a.answer : !failed || a.failed || !!a.answer) return;
    if (answer) a.answer = answer;
    a.failed = !answer;
    d.repaint();
  };
  const listen = (a: Aside, id: string): void => {
    off.push(d.ctx().data.watch("room.aside", { thread: id }, (v) => heard(a, v)));
    let cancel = (): void => undefined;
    const tick = (): void => {
      cancel = d.ctx().later(pollMs, () => {
        void d.ctx().data.get("room.aside", { thread: id }).catch(() => null).then((v) => {
          heard(a, v);
          if (state.aside === a && !a.answer && !a.failed) tick();
        });
      });
    };
    tick();
    off.push(() => cancel());
    void d.ctx().data.get("room.aside", { thread: id }).catch(() => null).then((v) => heard(a, v));
  };
  /** The card goes; an aside that was not kept is put away. */
  const close = (): void => {
    const id = state.aside?.id;
    stop();
    delete state.aside;
    d.repaint();
    if (id)
      void d.ctx().data.act("room.aside.close", { aside: id }).catch((e: { sentence?: string }) => {
        state.notice = e.sentence ?? "That side question could not be put away.";
        d.repaint();
      });
  };
  return {
    close,
    stop,
    async ask(chat: string, question: string): Promise<boolean> {
      if (state.aside) close();
      const a: Aside = { chat, question };
      state.aside = a;
      d.repaint();
      try {
        const out = (await d.ctx().data.act("room.aside.ask", { thread: chat, question, key: d.key() })) as { aside?: string } | null;
        if (!out?.aside) throw new Error("not taken");
        // closed while it was on its way
        if (state.aside !== a) return void d.ctx().data.act("room.aside.close", { aside: out.aside }), true;
        a.id = out.aside;
        listen(a, out.aside);
        return true;
      } catch (e) {
        if (state.aside === a) delete state.aside;
        state.notice = (e as { sentence?: string }).sentence ?? "That question did not go out.";
        d.repaint();
        return false;
      }
    },
    async keep(): Promise<void> {
      const a = state.aside;
      if (!a?.id || !a.answer) return;
      // the card goes before the wait: a second press finds nothing to keep
      delete state.aside;
      d.repaint();
      try {
        await d.ctx().data.act("room.aside.keep", { aside: a.id, key: d.key() });
        stop();
      } catch (e) {
        state.aside ??= a;
        throw e;
      }
    },
  };
}
