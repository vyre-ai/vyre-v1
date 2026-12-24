// The chat's own menu on the computer: a panel under the head, one question before anything is taken away, and Undo after.
import { actsFor, askFor, callFor, doneFor, factsOf, pickFor, type Call, type ChatAct, type ChatFacts } from "../chatmenu/chatmenu.ts";
import type { SurfaceData } from "../surface.ts";
import type { Person } from "./queries.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export interface ChatUi {
  facts: ChatFacts | null;
  step: "" | ChatAct | "done";
  text: string;
  err: string;
  busy: boolean;
  done?: ReturnType<typeof doneFor>;
}

export interface ChatMenuDeps {
  state: { chat: ChatUi | null; me: string; people: Map<string, Person>; view: { thread: { id: string } } | null; menu: { open: boolean }; pop: unknown };
  data(): SurfaceData;
  repaint(): void;
  /** The chat was renamed or its people changed: read it again. */
  reload(): Promise<unknown>;
  /** The chat on screen is no longer one I am looking at. */
  gone(): Promise<unknown>;
}

export interface ChatMenu {
  /** True when the press was the chat menu's own. Any other press closes the menu and is left to the room. */
  act(name: string, data: Record<string, string>): boolean;
  input(value: string): void;
  key(key: string): boolean;
}

const words = (e: unknown): string => (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));

export function createChatMenu(d: ChatMenuDeps): ChatMenu {
  const { state, repaint } = d;

  const open = async (): Promise<void> => {
    const id = state.view?.thread.id;
    if (!id) return;
    const m: ChatUi = { facts: null, step: "", text: "", err: "", busy: false };
    state.chat = m;
    state.menu.open = false;
    state.pop = null;
    repaint();
    try {
      const names = Object.fromEntries([...state.people].map(([k, p]) => [k, p.name]));
      const f = factsOf(await d.data().get("chatmenu.chat", { threadId: id }), { me: state.me, names });
      if (f.threadId) m.facts = f;
      else m.err = "This chat could not be read.";
    } catch (e) {
      m.err = words(e);
    }
    repaint();
  };

  const send = async (c: Call): Promise<void> => void (await d.data().act("chatmenu." + c.act, c.input));

  const run = async (m: ChatUi, k: ChatAct, value = ""): Promise<void> => {
    if (m.busy || !m.facts) return;
    const facts = m.facts;
    m.busy = true;
    m.err = "";
    repaint();
    try {
      await send(callFor(k, facts, value));
      m.done = doneFor(k, facts);
      m.step = "done";
      if (!m.done.closes) await d.reload();
    } catch (e) {
      m.err = words(e);
    }
    m.busy = false;
    repaint();
  };

  const close = (): void => {
    const gone = state.chat?.done?.closes === true;
    state.chat = null;
    repaint();
    if (gone) void d.gone();
  };

  const undo = async (m: ChatUi): Promise<void> => {
    if (m.busy || !m.done?.undo) return;
    m.busy = true;
    try {
      await send(m.done.undo);
      state.chat = null;
    } catch (e) {
      m.err = words(e);
      m.busy = false;
    }
    repaint();
  };

  const save = (m: ChatUi): void => {
    if (m.step === "rename" && m.text.trim()) void run(m, "rename", m.text.trim());
  };

  return {
    act(name, data) {
      const m = state.chat;
      if (!name.startsWith("cm")) {
        if (m) close();
        return false;
      }
      if (name === "cmopen") {
        if (m) close();
        else void open();
        return true;
      }
      if (!m) return true;
      const step = m.step === "done" ? "" : m.step;
      if (name === "cmx") close();
      else if (name === "cmundo") void undo(m);
      else if (name === "cmyes" && step) void run(m, step);
      else if (name === "cmwho" && step) void run(m, step, data["id"] ?? "");
      else if (name === "cmsave") save(m);
      else if (name === "cmact" && m.facts) {
        const k = data["k"] as ChatAct;
        m.err = "";
        if (k !== "rename" && !askFor(k, m.facts) && !pickFor(k, m.facts)) void run(m, k);
        else {
          m.step = k;
          m.text = m.facts.name;
          repaint();
        }
      }
      return true;
    },
    input(value) {
      if (state.chat) state.chat.text = value;
    },
    key(key) {
      const m = state.chat;
      if (!m) return false;
      if (key === "Escape") close();
      else if (key === "Enter" && m.step === "rename") save(m);
      else return false;
      return true;
    },
  };
}

const button = (act: string, label: string, cls = "opt", data?: Record<string, string>): VNode => h("button", { cls, act, attrs: { type: "button" }, ...(data ? { data } : {}) }, label);

function body(m: ChatUi): { title: string; kids: (VNode | null)[] } {
  const f = m.facts;
  if (!f) return { title: "Chat", kids: [m.err ? null : h("p", { cls: "hint" }, "Loading")] };
  if (m.step === "done" && m.done)
    return { title: f.name || "Chat", kids: [h("p", { cls: "hint", attrs: { role: "status" } }, m.done.words), m.done.undo ? button("cmundo", "Undo") : null, button("cmx", "Done", "opt cm-go")] };
  const k = m.step === "" || m.step === "done" ? null : m.step;
  if (k === "rename") {
    const input = h("input", { cls: "rm-cmname", attrs: { id: "rm-cmname", type: "text", value: m.text, autocomplete: "off", "aria-label": "Name" } });
    return { title: f.channelId ? "Rename channel" : "Rename", kids: [input, button("cmsave", "Save", "opt cm-go")] };
  }
  const pick = k ? pickFor(k, f) : null;
  if (pick) return { title: pick.title, kids: [h("p", { cls: "hint" }, pick.words), ...pick.list.map((p) => button("cmwho", p.name, "opt", { id: p.id }))] };
  const q = k ? askFor(k, f) : null;
  if (q) return { title: q.title, kids: [h("p", { cls: "hint" }, q.words), button("cmyes", q.yes, "opt cm-bad"), button("cmx", "Cancel")] };
  return { title: f.name || "Chat", kids: actsFor(f).map((a) => button("cmact", a.label, a.danger ? "opt cm-bad" : "opt", { k: a.k })) };
}

export function chatPanel(m: ChatUi | null): VNode | null {
  if (!m) return null;
  const b = body(m);
  return h("div", { cls: "rm-pop rm-chat", attrs: { role: "dialog", "aria-label": "Chat options" } }, h("b", { cls: "cm-t" }, b.title), ...b.kids, m.err ? h("p", { cls: "hint cm-err", attrs: { role: "alert" } }, m.err) : null);
}
