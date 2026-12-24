// The one composer's door: a sentence typed in "Ask anyone, or start anything" goes to your main chat with the Assistant and opens it. The reply, and an approval it holds,
// are drawn by the conversation window (the room surface); here the shell does what only it can: find the Assistant, find that chat, post the sentence, open the window,
// and say plainly when there is no AI account to answer with (with a button to set one up) or when something failed (the sentence comes back to the bar).
import type { App } from "./app.ts";
import { again, CANNOT_KEEP, deliver, forget, keep, letGo, newKey, onArrived, onItsWay, replace, resend, takeOld } from "../outbox.ts";
import type { Unsent } from "../outbox.ts";
import { giveBack, placeNow } from "./box.ts";
import { addHtml } from "./dom.ts";
import { esc, ic } from "./util.ts";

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
  app.ask = async (text) => {
    clearAskNotice(app);
    const at = placeNow(app);
    const back = (): void => giveBack(app, at, text); // nothing was sent: the words stay where they were typed
    // written down on this device before anything is asked of the server: with no line the first question already fails, and a reload in the middle loses nothing
    const me = writer || (await myId());
    const old = again(me, "", text);
    const e: Unsent = { key: old?.key ?? newKey(), me, thread: old?.thread ?? "", text, at: ctx.now(), from: "" };
    const safe = replace(e);
    /* it did not go and the words are back in the bar: they wait there, and never go out by themselves */
    const stays = (): void => void keep({ ...e, held: true });
    let sending = false;
    try {
      /* an AI account is what answers; with none the chat would sit there unanswered, so say so first. A product that cannot say (no map) is not a reason to stop. */
      const accounts = await app.get("shell.accounts");
      if (accounts && accounts.count === 0) {
        stays();
        back();
        return notice(app, "No AI account is set up, so nobody can answer yet.", { act: "open-tool", k: "ai", label: "Set up an AI account" });
      }
      const who = await app.get("shell.assistant");
      if (!who) {
        stays();
        back();
        return notice(app, "There is no Assistant in this Space yet.");
      }
      // a sentence this browser cannot keep stays in the bar until it is in the chat
      if (!safe) {
        back();
        if (onItsWay(e)) return forget(e.key);
        notice(app, CANNOT_KEEP);
      }
      sending = true;
      await deliver(e, post);
      if (!safe) {
        clearAskNotice(app);
        if (field.value === text) field.value = "";
      }
      app.go({ kind: "chat", id: e.thread, title: who.name });
    } catch (err) {
      // once it was on its way, deliver has already kept or dropped it
      if (!sending) stays();
      back();
      const sentence = (err as { sentence?: string }).sentence ?? "Couldn't open the chat. Try again.";
      notice(app, sentence);
    }
  };
}
