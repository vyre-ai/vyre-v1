// The chat's own menu on the computer: a panel under the head, one question before anything is taken away, and Undo after.
import { agentMain } from "./agent-side.ts";
import { actsFor, askFor, callFor, doneFor, factsOf, mayRename, pickFor, reportFromHere, type Call, type ChatAct, type ChatFacts } from "../chatmenu/chatmenu.ts";
import type { SurfaceData } from "../surface.ts";
import type { Person, Thread } from "./queries.ts";
import { h, outline } from "./vnode.ts";
import { chatAddress } from "../message-link.ts";
import type { Copy } from "../copy.ts";
import type { VNode } from "./vnode.ts";

export interface ChatUi {
  facts: ChatFacts | null;
  /** Whose Chrome this chat opens: its project's, or its agent's. */
  chrome?: string | undefined;
  step: "" | ChatAct | "done";
  text: string;
  err: string;
  busy: boolean;
  done?: ReturnType<typeof doneFor>;
  /** Opened by pressing the title: the name stands at the top, ready to change. */
  title?: boolean;
}

export interface ChatMenuDeps {
  state: { chat: ChatUi | null; me: string; people: Map<string, Person>; view: { thread: { id: string } } | null; menu: { open: boolean }; pop: unknown; mate?: string | undefined; threads: readonly Thread[]; head?: { solo?: boolean | undefined } | null; composer?: { lead: string } | null; project?: { id: string } | null | undefined };
  data(): SurfaceData;
  copy(): Copy | undefined;
  repaint(): void;
  /** Keep the whole chat as a file; false when the menu was left before it was all read. */
  export(title: string, wanted: () => boolean): Promise<boolean>;
  /** The chat was renamed or its people changed: read it again. */
  reload(): Promise<unknown>;
  /** The chat on screen is no longer one I am looking at. */
  gone(): Promise<unknown>;
  /** Opens the page that makes an agent of this chat. */
  makeAgent(threadId: string): void;
  /** A name that could not be saved after the panel was left. */
  say(sentence: string): void;
}

export interface ChatMenu {
  /** True when the press was the chat menu's own. Any other press closes the menu and is left to the room. */
  act(name: string, data: Record<string, string>): boolean;
  input(value: string): void;
  key(key: string, composing?: boolean): boolean;
}

const words = (e: unknown): string => (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));

const naming = (k: ChatUi["step"]): k is "rename" | "renameproject" => k === "rename" || k === "renameproject";

export function createChatMenu(d: ChatMenuDeps): ChatMenu {
  const { state, repaint } = d;

  const open = async (title = false): Promise<void> => {
    const id = state.view?.thread.id;
    if (!id) return;
    const m: ChatUi = { facts: null, step: "", text: "", err: "", busy: false, ...(title ? { title } : {}) };
    state.chat = m;
    state.menu.open = false;
    state.pop = null;
    repaint();
    try {
      const names = Object.fromEntries([...state.people].map(([k, p]) => [k, p.name]));
      const row = await d.data().get("chatmenu.chat", { threadId: id });
      const f = factsOf(row, { me: state.me, names, closed: [...state.people.values()].filter((p) => p.closed).map((p) => p.id) });
      f.oneChat = agentMain(state.mate, state.threads, id);
      if (f.threadId) {
        m.facts = f;
        m.chrome = f.project?.id ?? state.project?.id ?? state.mate ?? ((state.head?.solo && state.composer?.lead) || undefined);
        m.text = f.name;
        if (m.title && !mayRename(f)) m.title = false;
      }
      else m.err = "This chat could not be read.";
    } catch (e) {
      m.err = words(e);
    }
    repaint();
  };

  const send = async (c: Call): Promise<unknown> => await d.data().act("chatmenu." + c.act, c.input);

  const run = async (m: ChatUi, k: ChatAct, value = "", how = ""): Promise<void> => {
    if (m.busy || !m.facts) return;
    const facts = m.facts;
    m.busy = true;
    m.err = "";
    repaint();
    try {
      const answer = await send(callFor(k, facts, value, how));
      // a chat that carries the project's own name keeps carrying it, or Home goes on showing the old one
      if (k === "renameproject" && facts.name === facts.project?.name) {
        await send(callFor("rename", facts, value));
        m.facts = { ...facts, name: value };
      }
      m.done = doneFor(k, facts, value, answer);
      m.step = "done";
      if (!m.done.closes) await d.reload();
    } catch (e) {
      m.err = words(e);
    }
    m.busy = false;
    repaint();
  };

  /** The name in the field under the title, saved once: leaving, Enter and a press on a line below can all ask at the same time. */
  const saving = new Map<ChatUi, Promise<void>>();
  const saveName = (m: ChatUi): Promise<void> => {
    const going = saving.get(m);
    if (going) return going;
    const name = m.text.trim();
    const facts = m.facts;
    if (!m.title || !facts || !name || name === facts.name) return Promise.resolve();
    const run = (async () => {
      try {
        await send(callFor("rename", facts, name));
        m.facts = { ...facts, name };
        m.err = "";
        await d.reload();
      } catch (e) {
        m.err = words(e);
        if (state.chat !== m) d.say(m.err);
      }
      saving.delete(m);
      repaint();
    })();
    saving.set(m, run);
    return run;
  };

  const link = async (m: ChatUi): Promise<void> => {
    const address = m.facts ? chatAddress(m.facts.threadId) : "";
    const copy = d.copy();
    m.err = "";
    try {
      if (!address || !copy) throw new Error("There is no address to give yet.");
      await copy(address);
      m.done = { words: "Link copied.", closes: false };
      m.step = "done";
    } catch (e) {
      m.err = words(e);
    }
    repaint();
  };

  const exportChat = async (m: ChatUi): Promise<void> => {
    if (m.busy || !m.facts) return;
    m.busy = true;
    m.err = "";
    repaint();
    try {
      if (await d.export(m.facts.name, () => state.chat === m)) {
        m.done = { words: "Saved as Markdown.", closes: false };
        m.step = "done";
      }
    } catch {
      m.err = "The whole chat could not be read, so nothing was saved.";
    }
    m.busy = false;
    repaint();
  };

  const close = (): void => {
    if (state.chat?.title) void saveName(state.chat);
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
      if (state.chat === m) state.chat = null;
    } catch (e) {
      m.err = words(e);
      m.busy = false;
    }
    repaint();
  };

  const also = async (m: ChatUi): Promise<void> => {
    const then = m.done?.then;
    if (m.busy || !then) return;
    m.busy = true;
    m.err = "";
    try {
      await send(then.call);
      for (const c of then.more ?? []) await send(c);
      m.done = { words: then.words, closes: false };
    } catch (e) {
      m.err = words(e);
    }
    m.busy = false;
    repaint();
  };

  const save = (m: ChatUi): void => {
    if (naming(m.step) && m.text.trim()) void run(m, m.step, m.text.trim());
  };

  return {
    act(name, data) {
      const m = state.chat;
      if (!name.startsWith("cm")) {
        if (m) close();
        return false;
      }
      if (name === "cmtitle") {
        const again = m?.title;
        if (m) close();
        if (!again) void open(true);
        return true;
      }
      if (name === "cmleft") {
        if (m?.title) close();
        return true;
      }
      if (name === "cmopen") {
        if (m) close();
        else void open();
        return true;
      }
      if (!m) return true;
      const step = m.step === "done" ? "" : m.step;
      if (name === "cmx") close();
      else if (name === "cmlink") void link(m);
      else if (name === "cmexport") void exportChat(m);
      else if (name === "cmreport") {
        close();
        reportFromHere();
      }
      else if (name === "cmundo") void undo(m);
      else if (name === "cmthen") void also(m);
      else if (name === "cmyes" && step) void run(m, step);
      else if (name === "cmwho" && step) void run(m, step, data["id"] ?? "", data["how"] ?? "");
      else if (name === "cmsave") save(m);
      else if (name === "cmact" && m.facts && m.title) {
        // a name half typed is saved first, then the line that was pressed
        void saveName(m).then(() => {
          if (state.chat !== m || m.err) return;
          m.title = false;
          this.act(name, data);
        });
      } else if (name === "cmact" && m.facts) {
        const k = data["k"] as ChatAct;
        m.err = "";
        if (k === "makeagent") {
          close();
          d.makeAgent(m.facts.threadId);
        } else if (!naming(k) && !askFor(k, m.facts) && !pickFor(k, m.facts)) void run(m, k);
        else {
          m.step = k;
          m.text = k === "renameproject" ? (m.facts.project?.name ?? "") : m.facts.name;
          repaint();
        }
      }
      return true;
    },
    input(value) {
      if (state.chat) state.chat.text = value;
    },
    key(key, composing) {
      const m = state.chat;
      // the Enter that only picks a word, or the Escape that drops it, is the keyboard's own
      if (!m || composing) return false;
      if (key === "Escape") {
        // the old name comes back: nothing is saved
        if (m.title) m.text = m.facts?.name ?? "";
        close();
      } else if (key === "Enter" && m.title && m.step === "") close();
      else if (key === "Enter" && naming(m.step)) save(m);
      else return false;
      return true;
    },
  };
}

const button = (act: string, label: string, cls = "opt", data?: Record<string, string>, sub?: string): VNode =>
  h("button", { cls, act, attrs: { type: "button" }, ...(data ? { data } : {}) }, sub ? h("span", { cls: "cm-w" }, label, h("small", null, sub)) : label);

const chromeLine = (m: ChatUi): VNode | null => (m.chrome ? button("chromeopen", "Browser and terminal", "opt cm-web", { id: m.chrome }) : null);

function body(m: ChatUi): { title: string; kids: (VNode | null)[] } {
  const f = m.facts;
  if (!f) return { title: "Chat", kids: [m.err ? null : outline(3)] };
  if (m.step === "done" && m.done)
    return { title: f.name || "Chat", kids: [h("p", { cls: "hint", attrs: { role: "status" } }, m.done.words), m.done.undo ? button("cmundo", "Undo") : null, m.done.then ? button("cmthen", m.done.then.label) : null, button("cmx", "Done", "opt cm-go")] };
  const k = m.step === "" || m.step === "done" ? null : m.step;
  if (m.title && !k) {
    const input = h("input", { cls: "rm-cmname", attrs: { id: "rm-cmname", type: "text", value: m.text, autocomplete: "off", "aria-label": "Name" } });
    return { title: "", kids: [input, chromeLine(m), ...actsFor(f).filter((a) => a.k !== "rename").map((a) => button("cmact", a.label, a.danger ? "opt cm-bad" : "opt", { k: a.k }))] };
  }
  if (k && naming(k)) {
    const input = h("input", { cls: "rm-cmname", attrs: { id: "rm-cmname", type: "text", value: m.text, autocomplete: "off", "aria-label": "Name" } });
    return { title: k === "rename" ? "Rename" : "Rename project", kids: [input, button("cmsave", "Save", "opt cm-go")] };
  }
  const pick = k ? pickFor(k, f) : null;
  if (pick) return { title: pick.title, kids: [h("p", { cls: "hint" }, pick.words), ...pick.list.map((p) => button("cmwho", p.label, "opt", { id: p.id, ...(p.how ? { how: p.how } : {}) }, p.sub))] };
  const q = k ? askFor(k, f) : null;
  if (q) return { title: q.title, kids: [h("p", { cls: "hint" }, q.words), button("cmyes", q.yes, "opt cm-bad"), button("cmx", "Cancel")] };
  return { title: f.name || "Chat", kids: [button("findopen", "Find in this chat"), button("cmlink", "Copy link"), button("cmexport", m.busy ? "Exporting" : "Export"), chromeLine(m), ...actsFor(f).map((a) => button("cmact", a.label, a.danger ? "opt cm-bad" : "opt", { k: a.k })), button("cmreport", "Report a problem")] };
}

/** `first` and `last`: what the chat's head has no buttons for, before and after the chat's own lines. */
export function chatPanel(m: ChatUi | null, first: VNode[] = [], last: VNode[] = []): VNode | null {
  if (!m) return null;
  const b = body(m);
  const whole = m.step === "" && !m.title;
  const rule = (on: boolean): VNode | null => (on ? h("hr", { cls: "cm-hr" }) : null);
  return h("div", { cls: "rm-pop rm-chat" + (m.title ? " at-title" : ""), attrs: { role: "dialog", "aria-label": "Chat options" } }, b.title ? h("b", { cls: "cm-t" }, b.title) : null, ...(whole ? [...first, rule(first.length > 0)] : []), ...b.kids, ...(whole ? [rule(last.length > 0), ...last] : []), m.err ? h("p", { cls: "hint cm-err", attrs: { role: "alert" } }, m.err) : null);
}
