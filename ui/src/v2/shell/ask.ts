// The one composer's door: a sentence typed in "Ask anyone, or start anything" goes to your main chat with your own agent and opens it. The reply, and an approval it holds,
// are drawn by the conversation window (the room surface); here the shell does what only it can: find that agent, find that chat, post the sentence, open the window,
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

/** The notice above the bar: one line, a button when there is something to do, and a way to put it away. */
export function notice(app: App, text: string, action?: { act: string; k?: string; label: string }): void {
  app.sg.querySelector(".x7-askn")?.remove();
  const button = action ? `<button class="x7-askn-b" data-act="${esc(action.act)}"${action.k ? ` data-k="${esc(action.k)}"` : ""}>${esc(action.label)}</button>` : "";
  addHtml(app.sg, "beforeend", `<div class="x7-askn" role="status"><span>${esc(text)}</span>${button}<button class="ib" data-act="askn-x" aria-label="Dismiss" title="Dismiss">${ic("close")}</button></div>`);
}
export const clearAskNotice = (app: App): void => void app.sg.querySelector(".x7-askn")?.remove();

export function installAsk(app: App): void {
  const { ctx, field } = app;
  const myId = async (): Promise<string> => (await app.get("session.me").catch(() => null))?.id ?? "";
  /** Finds the chat if the message does not have one yet, and posts it. The server posts it once however often it arrives. */
  const post = async (e: Unsent): Promise<boolean> => {
    if (!e.thread) {
      const who = await app.get("shell.assistant");
      if (!who) return false;
      const started = (await ctx.data.act("shell.chat.main", { agentId: who.agentId })) as { threadId?: string } | null;
      if (!started?.threadId) throw new Error("no thread");
      e.thread = started.threadId;
      keep(e);
    }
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
  /** Files cannot be written down to go later: they stay in the box until your chat with the Assistant has taken them. */
  const askWithFiles = async (text: string, files: File[]): Promise<void> => {
    const stays = (sentence: string, action?: Parameters<typeof notice>[2]): void => {
      giveBack(app, "", text);
      notice(app, sentence, action);
    };
    try {
      const accounts = await app.get("shell.accounts");
      if (accounts && accounts.count === 0) return stays("No AI account is set up, so nobody can answer yet.", { act: "open-tool", k: "ai", label: "Set up an AI account" });
      const who = await app.get("shell.assistant");
      if (!who) return stays("There is no Assistant in this Space yet.");
      const started = (await ctx.data.act("shell.chat.main", { agentId: who.agentId })) as { threadId?: string } | null;
      if (!started?.threadId) throw new Error("no thread");
      app.go({ kind: "chat", id: started.threadId, title: who.name });
      const chat = [...app.live.values()].find((l) => l.pane.id === "c:" + started.threadId);
      if (chat?.surface?.say?.(text, files)) app.attach.clear();
      else stays("Your files did not go. Add them again in the chat.");
    } catch (err) {
      stays((err as { sentence?: string }).sentence ?? "Couldn't open the chat. Try again.");
    }
  };
  const toChat = (id: string, title: string): void => app.go({ kind: "chat", id, title });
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
  /** No AI account: the words are in the chat, and it says why nobody answers. */
  const noAccount = (): void => notice(app, "No AI account is set up, so nobody can answer yet.", { act: "open-tool", k: "ai", label: "Set up an AI account" });

  app.ask = async (text, files) => {
    clearAskNotice(app);
    if (files?.length) return askWithFiles(text, files);
    const at = placeNow(app);
    const from = speaksTo(app);
    const back = (): void => giveBack(app, at, text); // nothing was sent: the words stay where they were typed
    // written down on this device before anything is asked of the server: with no line the first question already fails, and a reload in the middle loses nothing
    const me = writer || (await myId());
    const old = again(me, "", text);
    const main = mainChat(me);
    const e: Unsent = { key: old?.key ?? newKey(), me, thread: old?.thread || main?.thread || "", text, at: ctx.now(), from: "" };
    const safe = replace(e);
    /* it did not go and the words are back in the bar: they wait there, and never go out by themselves */
    const stays = (): void => void keep({ ...e, held: true });
    let name = main?.name ?? "Your agent";
    // the chat opens now, with the words in it: nothing has been asked yet
    if (safe) toChat(e.thread || "new", name);
    const still = staying(app); // the window in front once the words are in their chat
    let sending = false;
    try {
      if (!main) {
        /* an AI account is what answers; with none the chat would sit there unanswered. A product that cannot say (no map) is not a reason to stop. */
        const accounts = await app.get("shell.accounts");
        if (accounts && accounts.count === 0) {
          stays();
          dropNew(from);
          back();
          return noAccount();
        }
        const who = await app.get("shell.assistant");
        if (!who) {
          stays();
          dropNew(from);
          back();
          return notice(app, NO_AGENT_LINE);
        }
        name = who.name;
      }
      // a sentence this browser cannot keep stays in the bar until it is in the chat
      if (!safe) {
        back();
        if (onItsWay(e)) return forget(e.key);
        notice(app, CANNOT_KEEP);
      }
      sending = true;
      // with its chat already open, an AI account is asked about beside the sending, never before it
      const checked = main ? app.get("shell.accounts").then((a) => (a?.count === 0 ? noAccount() : undefined), () => undefined) : null;
      await deliver(e, post);
      await checked;
      if (!safe) {
        clearAskNotice(app);
        if (field.value === text) field.value = "";
      }
      if (!main) {
        if (still()) toChat(e.thread, name); // gone elsewhere meanwhile: it is sent, and nothing opens over that
        dropNew();
      }
      const who = await app.get("shell.assistant").catch(() => null);
      // a different Assistant since last time: the next Enter finds the chat again
      setMainChat(!who ? null : main && who.agentId !== main.agent ? null : { me, thread: e.thread, name: who.name, agent: who.agentId });
    } catch (err) {
      // once it was on its way, deliver has already kept or dropped it
      if (!sending) stays();
      else if (main) setMainChat(null);
      if (!main) dropNew(from);
      back();
      const sentence = (err as { sentence?: string }).sentence ?? "Couldn't open the chat. Try again.";
      notice(app, sentence);
    }
  };
}
