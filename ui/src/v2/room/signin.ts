// An agent needs a person to sign in (terminal.ask_signin, computers.browser.ask_signin): the card in the chat, who may take over, and the two hand-over presses. The place to type is signin-panel.ts.
import type { SurfaceCtx, SurfaceData } from "../surface.ts";
import type { Message, Signin, SigninWho } from "./queries.ts";
import type { CardState } from "./view.ts";
import { openSigninPanel } from "./signin-panel.ts";
import type { SigninPanel } from "./signin-panel.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;
type Line = Extract<Message, { k: "line" }>;

export function signinView(s: CardState, a: Ask, sg: Signin, face: VNode | string | null): VNode {
  const who = s.signin?.[a.id];
  const term = sg.surface === "terminal";
  const where = `Sign in ${sg.site ? "to " + sg.site + " " : ""}in its ${term ? "terminal" : "browser"}.`;
  return h(
    "div",
    { cls: "askc", data: { ask: a.id } },
    face,
    h(
      "div",
      { cls: "qbody" },
      h("b", null, a.question),
      h("span", { cls: "si-where" }, where),
      who?.s === "may"
        ? h(
            "div",
            { cls: "prb" },
            h("button", { cls: "do", act: "signopen", data: { id: a.id }, attrs: { type: "button" } }, term ? "Open terminal" : "Open browser"),
            h("button", { cls: "si-cant", act: "qpick", data: { id: a.id, key: "cannot" }, attrs: { type: "button" } }, "I can't sign in"),
          )
        : who
          ? h("span", { cls: "si-wait" }, `Waiting for ${who.for} to sign in`)
          : null,
    ),
  );
}

/** The line about a picture of the agent's live browser: who may take the browser over can open it from here. */
export function liveLine(s: CardState, m: Line): VNode {
  const may = s.signin?.[m.id]?.s === "may";
  const line = h("div", { cls: "ref quiet" }, h("em", null, m.text), may ? h("button", { cls: "undo", act: "looklive", data: { id: m.id, agent: m.live ?? "" }, attrs: { type: "button" } }, "Open browser") : null);
  const src = m.shot?.src;
  if (!src) return line;
  // set on the element itself: the shared attribute check refuses data: addresses, and this one was made here from a file the server gave
  const shot = h("button", { cls: "blk shot lookshot", act: "open-file", data: { id: m.shot!.fileId }, attrs: { type: "button", title: m.text } }, h("img", { attrs: { alt: m.text }, draw: { kind: "own", paint: (el) => el.setAttribute("src", src) } }));
  return h("div", { cls: "lookline" }, line, shot);
}

/** What a press on that line opens. */
export const look = (agentId: string): Signin => ({ surface: "browser", agentId, look: true });

/** A terminal take-over comes with a lease: keys are typed only against it. */
export async function takeOver(data: SurfaceData, sg: Signin): Promise<{ lease: string; nextSeq: number } | null> {
  if (sg.surface !== "terminal") {
    await data.act("room.signin.take", { agentId: sg.agentId });
    return null;
  }
  const got = (await data.act("room.signin.term.take", { terminalId: sg.terminalId })) as { lease?: unknown; nextSeq?: unknown } | null | undefined;
  return { lease: String(got?.lease ?? ""), nextSeq: Number(got?.nextSeq ?? 0) };
}

/** Gives the computer back, then, with a key, tells the agent how it went. A give-back that fails (the controls ran out) must not keep the answer back. */
export async function handBack(data: SurfaceData, sg: Signin, at: { thread: string; block: string }, key?: "done", held = true): Promise<void> {
  const back = !held ? Promise.resolve() : sg.surface === "terminal" ? data.act("room.signin.term.give", { terminalId: sg.terminalId }) : data.act("room.signin.give", { agentId: sg.agentId });
  await back.catch(() => null);
  if (key) await data.act("room.answer.question", { thread: at.thread, block: at.block, keys: [key] });
}

export interface Signins {
  read(m: Ask | Line): void;
  /** Opens the live browser a line shows. */
  watch(thread: string, agentId: string): void;
  /** Opens the place to sign in; `ended` runs when Done went through. */
  open(thread: string, m: Ask, ended: () => void): void;
  stop(): void;
}

export function createSignins(ctx: SurfaceCtx, state: CardState, repaint: () => void, alive: () => boolean): Signins {
  const asked = new Set<string>();
  let cur: { at: string; panel: SigninPanel } | null = null;
  const show = (signin: Signin, at: { thread: string; block: string }, ended: () => void): void => {
    const key = `${signin.surface}:${signin.terminalId ?? signin.agentId}:${at.block}`;
    // pressed again: the panel that is open stays, with the controls it holds
    if (cur?.at === key && cur.panel.isOpen()) return cur.panel.focus();
    const after = cur?.panel.close();
    cur = { at: key, panel: openSigninPanel({ data: ctx.data, signin, at, after, ended }) };
  };
  return {
    read(m) {
      const sg = m.k === "line" ? (m.live ? look(m.live) : undefined) : m.answered ? undefined : m.q?.signin;
      if (!sg || asked.has(m.id)) return;
      asked.add(m.id);
      const names = Object.fromEntries([...state.people].map(([id, p]) => [id, p.name]));
      void ctx.data
        .get("room.signin.who", { ...sg, me: state.me, names })
        // when it cannot be told the card offers nothing it cannot back
        .catch(() => ({ s: "wait", for: "the owner" }))
        .then((w) => {
          if (!alive()) return;
          (state.signin ??= {})[m.id] = w as SigninWho;
          repaint();
        });
    },
    open(thread, m, ended) {
      const q = m.q;
      if (!q?.signin) return;
      show(q.signin, { thread, block: q.block }, ended);
    },
    watch(thread, agentId) {
      show(look(agentId), { thread, block: "" }, () => {});
    },
    stop() {
      void cur?.panel.close();
      cur = null;
    },
  };
}
