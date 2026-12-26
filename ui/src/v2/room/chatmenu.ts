// The chat's own menu on the computer: a panel under the head, one question before anything is taken away, and Undo after.
import { actsFor, askFor, callFor, doneFor, factsOf, JOIN_LABEL, mayRename, offersJoin, pickFor, type Call, type ChatAct, type ChatFacts } from "../chatmenu/chatmenu.ts";
import { channelError, createInput, joinableFrom, newPick, rightsFrom, slugOf, VISIBILITY, type ChannelPick, type ChannelRights, type Visibility } from "../chatmenu/channel.ts";
import type { SurfaceData } from "../surface.ts";
import type { Person } from "./queries.ts";
import { h, outline } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export interface ChatUi {
  facts: ChatFacts | null;
  step: "" | ChatAct | "done" | "channels" | "newchannel";
  text: string;
  err: string;
  busy: boolean;
  done?: ReturnType<typeof doneFor>;
  /** Opened by pressing the title: the name stands at the top, ready to change. */
  title?: boolean;
  rights?: ChannelRights;
  pick?: ChannelPick;
}

export interface ChatMenuDeps {
  state: { chat: ChatUi | null; me: string; people: Map<string, Person>; view: { thread: { id: string } } | null; menu: { open: boolean }; pop: unknown };
  data(): SurfaceData;
  repaint(): void;
  /** The chat was renamed or its people changed: read it again. */
  reload(): Promise<unknown>;
  /** The chat on screen is no longer one I am looking at. */
  gone(): Promise<unknown>;
  /** A name that could not be saved after the panel was left. */
  say(sentence: string): void;
  /** Opens a chat by its id: the one of a channel just made or joined. */
  go(threadId: string): void;
}

export interface ChatMenu {
  /** True when the press was the chat menu's own. Any other press closes the menu and is left to the room. */
  act(name: string, data: Record<string, string>): boolean;
  input(value: string): void;
  key(key: string, composing?: boolean): boolean;
}

const words = (e: unknown): string => (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));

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
      // a server that does not say what I may do still decides it when asked to
      const [row, who] = await Promise.all([d.data().get("chatmenu.chat", { threadId: id }), d.data().get("chatmenu.me", {}).catch(() => null)]);
      m.rights = rightsFrom(who);
      const f = factsOf(row, { me: state.me, names });
      if (f.threadId) {
        m.facts = f;
        m.text = f.name;
        if (m.title && !mayRename(f)) m.title = false;
      }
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

  const channels = async (m: ChatUi): Promise<void> => {
    m.pick = newPick(m.rights?.make !== false);
    m.step = "channels";
    m.title = false;
    m.err = "";
    repaint();
    try {
      m.pick.list = joinableFrom(await d.data().get("chatmenu.channels", {}), state.me);
    } catch (e) {
      m.err = channelError(e);
    }
    repaint();
  };

  /** Joins or makes a channel and opens its chat; a refusal stays in the menu. */
  const enter = async (m: ChatUi, act: () => Promise<string>): Promise<void> => {
    if (m.busy) return;
    m.busy = true;
    m.err = "";
    repaint();
    try {
      const threadId = await act();
      if (state.chat !== m) return;
      state.chat = null;
      repaint();
      d.go(threadId);
    } catch (e) {
      m.err = channelError(e);
      m.busy = false;
      repaint();
    }
  };

  const join = (m: ChatUi, channelId: string): void => {
    const c = m.pick?.list?.find((x) => x.channelId === channelId);
    if (!c) return;
    void enter(m, async () => {
      await d.data().act("chatmenu.join", { channelId });
      return c.threadId;
    });
  };

  const make = (m: ChatUi): void => {
    const pick = m.pick;
    if (!pick || !slugOf(m.text)) return;
    void enter(m, async () => ((await d.data().act("chatmenu.newChannel", createInput(pick, m.text))) as { threadId: string }).threadId);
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
      const step = m.step === "done" || m.step === "channels" || m.step === "newchannel" ? "" : m.step;
      if (name === "cmx") close();
      else if (name === "cmundo") void undo(m);
      else if (name === "cmyes" && step) void run(m, step);
      else if (name === "cmwho" && step) void run(m, step, data["id"] ?? "");
      else if (name === "cmsave") save(m);
      else if (name === "cmjoin") void channels(m);
      else if (name === "cmchan") join(m, data["id"] ?? "");
      else if (name === "cmnew" && m.pick?.make) {
        m.step = "newchannel";
        m.text = "";
        m.err = "";
        repaint();
      } else if (name === "cmvis" && m.pick) {
        m.pick.visibility = data["k"] as Visibility;
        repaint();
      } else if (name === "cmcreate") make(m);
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
    key(key, composing) {
      const m = state.chat;
      // the Enter that only picks a word, or the Escape that drops it, is the keyboard's own
      if (!m || composing) return false;
      if (key === "Escape") {
        // the old name comes back: nothing is saved
        if (m.title) m.text = m.facts?.name ?? "";
        close();
      } else if (key === "Enter" && m.title && m.step === "") close();
      else if (key === "Enter" && m.step === "rename") save(m);
      else if (key === "Enter" && m.step === "newchannel") make(m);
      else return false;
      return true;
    },
  };
}

const button = (act: string, label: string, cls = "opt", data?: Record<string, string>): VNode => h("button", { cls, act, attrs: { type: "button" }, ...(data ? { data } : {}) }, label);

function body(m: ChatUi): { title: string; kids: (VNode | null)[] } {
  const f = m.facts;
  if (!f) return { title: "Chat", kids: [m.err ? null : outline(3)] };
  if (m.step === "done" && m.done)
    return { title: f.name || "Chat", kids: [h("p", { cls: "hint", attrs: { role: "status" } }, m.done.words), m.done.undo ? button("cmundo", "Undo") : null, button("cmx", "Done", "opt cm-go")] };
  const field = (label: string): VNode => h("input", { cls: "rm-cmname", attrs: { id: "rm-cmname", type: "text", value: m.text, autocomplete: "off", "aria-label": label, placeholder: label } });
  const pk = m.pick;
  if (m.step === "channels" && pk) {
    const none = pk.list && !pk.list.length ? h("p", { cls: "hint" }, "No channels to join.") : null;
    const loading = !pk.list && !m.err ? outline(3) : null;
    return { title: "Channels", kids: [loading, none, ...(pk.list ?? []).map((c) => button("cmchan", c.name, "opt", { id: c.channelId })), pk.make ? button("cmnew", "New channel", "opt cm-go") : null] };
  }
  if (m.step === "newchannel" && pk) {
    const who = VISIBILITY.map((v) => h("button", { cls: "opt cm-vis", act: "cmvis", data: { k: v.k }, attrs: { type: "button", "aria-pressed": String(pk.visibility === v.k) } }, h("b", {}, v.label), h("span", { cls: "hint" }, v.words)));
    return { title: "New channel", kids: [field("Name"), ...who, button("cmcreate", "Create channel", "opt cm-go")] };
  }
  const k = m.step === "" || m.step === "done" || m.step === "channels" || m.step === "newchannel" ? null : m.step;
  const join = m.rights?.any && offersJoin(f) ? button("cmjoin", JOIN_LABEL) : null;
  if (m.title && !k) {
    const input = h("input", { cls: "rm-cmname", attrs: { id: "rm-cmname", type: "text", value: m.text, autocomplete: "off", "aria-label": "Name" } });
    return { title: "", kids: [input, ...actsFor(f).filter((a) => a.k !== "rename").map((a) => button("cmact", a.label, a.danger ? "opt cm-bad" : "opt", { k: a.k })), join] };
  }
  if (k === "rename") {
    const input = h("input", { cls: "rm-cmname", attrs: { id: "rm-cmname", type: "text", value: m.text, autocomplete: "off", "aria-label": "Name" } });
    return { title: f.channelId ? "Rename channel" : "Rename", kids: [input, button("cmsave", "Save", "opt cm-go")] };
  }
  const pick = k ? pickFor(k, f) : null;
  if (pick) return { title: pick.title, kids: [h("p", { cls: "hint" }, pick.words), ...pick.list.map((p) => button("cmwho", p.name, "opt", { id: p.id }))] };
  const q = k ? askFor(k, f) : null;
  if (q) return { title: q.title, kids: [h("p", { cls: "hint" }, q.words), button("cmyes", q.yes, "opt cm-bad"), button("cmx", "Cancel")] };
  return { title: f.name || "Chat", kids: [button("findopen", "Find in this chat"), ...actsFor(f).map((a) => button("cmact", a.label, a.danger ? "opt cm-bad" : "opt", { k: a.k })), join] };
}

export function chatPanel(m: ChatUi | null): VNode | null {
  if (!m) return null;
  const b = body(m);
  return h("div", { cls: "rm-pop rm-chat" + (m.title ? " at-title" : ""), attrs: { role: "dialog", "aria-label": "Chat options" } }, b.title ? h("b", { cls: "cm-t" }, b.title) : null, ...b.kids, m.err ? h("p", { cls: "hint cm-err", attrs: { role: "alert" } }, m.err) : null);
}
