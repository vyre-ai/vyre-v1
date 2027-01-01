// The one composer's door: a sentence typed in "Ask anyone, or start anything" goes to your own agent as a new question, and its chat opens. The reply, and an approval it holds,
// are drawn by the conversation window (the room surface); here the shell does what only it can: send the sentence, open the window,
// and say plainly when there is no AI account to answer with (with a button to set one up) or when something failed (the sentence comes back to the bar).
import type { App } from "./app.ts";
import { again, CANNOT_KEEP, deliver, forget, keep, letGo, mainChat, newKey, onArrived, onItsWay, replace, resend, setMainChat, takeOld } from "../outbox.ts";
import type { Unsent } from "../outbox.ts";
import { giveBack, placeNow, speaksTo, staying } from "./box.ts";
import { closePane, openPane } from "./stage.ts";
import type { Pane } from "./stage.ts";
import { unvisit } from "./nav.ts";
import { addHtml } from "./dom.ts";
import { esc, ic } from "./util.ts";
import { NO_AGENT_LINE } from "../../../../lib/agent-kind.ts";
import { fromHome, homeSaid, NO_AI } from "../home-say.ts";
import { pressIn } from "../../../../lib/words/next-step.ts";
import type { HomeSaid } from "../home-say.ts";

/** The notice above the bar: one line, a button when there is something to do, and a way to put it away. */
export function notice(app: App, text: string, action?: { act: string; k?: string; label: string }): void {
  clearAskNotice(app);
  // a refusal whose next step a press can do gets that button (lib/words/next-step.ts)
  const press = action ? undefined : pressIn(text);
  const way = action ?? (press ? { act: "next-press", k: press.kind, label: press.label } : undefined);
  const button = way ? `<button class="x7-askn-b" data-act="${esc(way.act)}"${way.k ? ` data-k="${esc(way.k)}"` : ""}>${esc(way.label)}</button>` : "";
  addHtml(app.sg, "beforeend", noticeHtml(press?.text ?? text, button, "askn-x"));
}
/** The one notice line: words, a button if there is one, and close. A reminder is the same line with its own class (reminders.ts). */
export const noticeHtml = (text: string, button: string, closes: string, o: { cls?: string; attrs?: string } = {}): string =>
  `<div class="x7-askn${o.cls ?? ""}" role="status"${o.attrs ?? ""}><span>${esc(text)}</span>${button}<button class="ib" data-act="${closes}" aria-label="Dismiss" title="Dismiss">${ic("close")}</button></div>`;
/* a reminder is not this notice: another message never takes it away */
export const clearAskNotice = (app: App): void => void app.sg.querySelector(".x7-askn:not(.x7-remind)")?.remove();

export function installAsk(app: App): void {
  const { ctx, field } = app;
  const myId = async (): Promise<string> => (await app.get("session.me").catch(() => null))?.id ?? "";
  /** Words from Home start a talk of their own; the answer says where they landed. */
  const sayHome = async (e: Unsent): Promise<HomeSaid> => {
    const said = homeSaid(await ctx.data.act("shell.home.say", { text: e.text, key: e.key, ...(e.answering ? { answering: e.answering } : {}) }));
    e.thread = said.threadId;
    return said;
  };
  /** Sends one kept message. The server posts it once however often it arrives. */
  const post = async (e: Unsent): Promise<boolean> => {
    if (fromHome(e)) return !!(await sayHome(e));
    if (!e.thread) return false;
    await ctx.data.act("shell.chat.post", { threadId: e.thread, text: e.text, key: e.key });
    return true;
  };
  /* a sentence that a reload or a weak line cut off goes out now */
  let writer = "";
  void myId().then((me) => {
    writer = me;
    const waiting = takeOld("", me, ctx.now()).join(" ");
    if (waiting && !field.value) field.value = waiting;
    return resend(me, ctx.now(), post);
  });
  field.addEventListener?.("input", () => {
    if (writer && !field.value.trim()) letGo("", writer);
  });
  // said from the chat it went to: the bar must not offer the same words again
  onArrived((e) => {
    if ((e.from ?? e.thread) === "" && field.value === e.text) field.value = "";
  });
  const toChat = (id: string, title: string): void => void app.go({ kind: "chat", id, title });
  /** No AI account: it says so, with the way to set one up. */
  const noAccount = (): void => notice(app, NO_AI, { act: "open-tool", k: "ai", label: "Set up an AI account" });
  const refusedFor = (err: unknown, other: string): void => {
    const why = err as { sentence?: string; reason?: string };
    if (why.reason === "no_account") return noAccount();
    notice(app, why.sentence ?? other);
  };
  /* the same words with the same files, tried again, keep their key: the server then says them once */
  const tried = new WeakMap<File, { text: string; files: File[]; key: string }>();
  let filesGoing = false;
  /** Files cannot be written down to go later: they stay in the box until your Assistant has them. */
  const askWithFiles = async (text: string, files: File[]): Promise<void> => {
    const answering = speaksTo(app) ? undefined : app.asked.shown()?.messageId;
    const back = (): void => giveBack(app, "", text);
    if (filesGoing) return back();
    filesGoing = true;
    const still = staying(app);
    try {
      const accounts = await app.get("shell.accounts");
      if (accounts && accounts.count === 0) return (back(), noAccount());
      if (!(await app.get("shell.assistant"))) return (back(), notice(app, NO_AGENT_LINE));
      const old = tried.get(files[0] as File);
      const key = old && old.text === text && old.files.length === files.length && old.files.every((f, i) => f === files[i]) ? old.key : newKey();
      tried.set(files[0] as File, { text, files, key });
      notice(app, "Sending your files…");
      const said = homeSaid(await ctx.data.act("shell.home.say", { text, key, files, answering }));
      clearAskNotice(app);
      app.attach.clear();
      setMainChat({ me: writer || (await myId()), thread: said.threadId, name: said.name, agent: said.agentId });
      if (still()) toChat(said.threadId, said.name);
    } catch (err) {
      back();
      refusedFor(err, "Your files did not go. Try again.");
    } finally {
      filesGoing = false;
    }
  };
  /** The window shown while a first message finds its chat goes once the chat's own is there, or when it did not get there.
   *  `from` is the window the words were typed in: it comes back when they did not go, unless the person has moved on. */
  const dropNew = (from?: Pane): void => {
    const st = app.S.stage;
    const home = st.wallOver;
    const i = st.panes.findIndex((p) => p.key === "room.c:new");
    if (i >= 0) closePane(st, i);
    st.shelf = (st.shelf ?? []).filter((p) => p.key !== "room.c:new");
    unvisit(app.nav, "room.c:new");
    if (from && i >= 0 && !home && !st.panes.length && st.shelf.some((p) => p.key === from.key)) openPane(st, from);
    if (i >= 0) app.renderStage();
  };
  app.ask = async (text, files, how) => {
    clearAskNotice(app);
    if (files?.length) return askWithFiles(text, files);
    const at = placeNow(app);
    const from = speaksTo(app);
    /* words that are their own request (Customize) never answer the question on Home */
    const answering = from || how?.own ? undefined : app.asked.shown()?.messageId;
    const back = (): void => giveBack(app, at, text); // nothing was sent: the words stay where they were typed
    // written down on this device before anything is asked of the server: with no line the first question already fails, and a reload in the middle loses nothing
    const me = writer || (await myId());
    const old = again(me, "", text);
    const main = mainChat(me);
    const e: Unsent = { key: old?.key ?? newKey(), me, thread: old?.thread || main?.thread || "", text, at: ctx.now(), from: "", ...(answering ? { answering } : {}) };
    const safe = replace(e);
    /* it did not go and the words are back in the bar: they wait there, and never go out by themselves */
    const stays = (): void => void keep({ ...e, held: true });
    let name = main?.name ?? "Your agent";
    // the chat opens now, with the words in it: nothing has been asked yet
    if (safe) toChat(e.thread || "new", name);
    const still = staying(app); // the window in front once the words are in their chat
    let sending = false;
    try {
      // a sentence this browser cannot keep stays in the bar until it is in the chat
      if (!safe) {
        back();
        if (onItsWay(e)) return forget(e.key);
        notice(app, CANNOT_KEEP);
      }
      sending = true;
      let said = null as HomeSaid | null;
      await deliver(e, async (x) => !!(said = await sayHome(x)));
      if (!safe) {
        clearAskNotice(app);
        if (field.value === text) field.value = "";
      }
      if (!said) return;
      // gone elsewhere meanwhile: it is sent, and nothing opens over that
      if ((!main || said.threadId !== main.thread) && still()) toChat(said.threadId, said.name || name);
      if (!main) dropNew();
      setMainChat({ me, thread: said.threadId, name: said.name, agent: said.agentId });
    } catch (err) {
      // once it was on its way, deliver has already kept or dropped it: one the server refused (no AI account, no Assistant) waits for the person
      if (!sending) stays();
      else if (main) setMainChat(null);
      if (!main) dropNew(from);
      back();
      refusedFor(err, "Couldn't send that. Try again.");
    }
  };
}
