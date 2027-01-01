// The message box: the words on top, one row of tools under them. One box for a private chat, a group, a project and a side thread (../composer.css).
import { offerViews } from "./send-offer.ts";
import { HIDING_OFF } from "./sent-for.ts";
import { NO_VOICE } from "./talk.ts";
import { pressIn } from "../../../../lib/words/next-step.ts";
import { boxAnswer, waiting } from "./box-answer.ts";
import { COLOURS, faceKnown, recipe } from "../faces/shapes.ts";
import { chipOf, sizeWords } from "../file-chips.ts";
import { aiButton, aiMenu } from "./ai-menu.ts";
import { askCards } from "./ask-dock.ts";
import { asideView } from "./aside.ts";
import { folderNotesLine } from "./folder-notes.ts";
import { compactingLine } from "./full.ts";
import { invitedViews } from "./invited.ts";
import { placeName, runsLine, runsMenu } from "./runs-on.ts";
import { quoteLine } from "./msg-view.ts";
import { nowView } from "./side.ts";
import { draftView, pausedView } from "./start.ts";
import { face, firstName, icon, iconButton, nameOf } from "./view.ts";
import type { RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export function placeholderFor(s: RoomState): string {
  const boxed = boxAnswer(s);
  if (boxed) return boxed.hint;
  const c = s.composer;
  if (inThread(s)) return "Reply in this thread";
  if (s.project) return c?.lead && s.personal ? "Message " + sayName(s, c.lead) : "Message the team";
  const who = c?.to || c?.lead;
  if (!who) return c && !s.guest ? "Message the team" : "Message";
  const name = sayName(s, who);
  return (!c?.to && goingOn(s, nameOf(s, who), name)) || "Message " + name;
}

const cut = (text: string, at: number): string => (text.length > at ? text.slice(0, at - 1).trimEnd() + "\u2026" : text);
/** A name as the box says it: firstName's rule, and only a very long one is cut. */
const sayName = (s: RoomState, id: string): string => cut(firstName(s, id), 30);

/** In an agent's own chat that has begun: what to say while it works, or what the chat is about. "" for a fresh one. */
function goingOn(s: RoomState, full: string, name: string): string {
  if (!s.head?.solo) return "";
  // while it works the box says whom the words go to, and nothing more
  if (s.view?.live ?? s.live) return "";
  const topic = s.head.thread.name;
  if (!s.view?.messages.length || topic === full || topic === "New chat") return "";
  return "Go on with " + cut(topic, 40);
}

/** Who answers what is written here: the lead, or in a project nobody leads the agent the server says will (Composer.agent). */
const answerer = (s: RoomState): string => s.composer?.lead || (s.project && s.composer?.agent) || "";

/** Whether who answers can be chosen here: a project with more than one in it. */
const choosesLead = (s: RoomState): boolean => !!s.project && s.project.team.length >= 2;

/** A side thread is answered in one line; the chat it belongs to keeps the full box. */
const inThread = (s: RoomState): boolean => {
  const here = s.view?.thread.id;
  return !!s.beside || (s.threads.some((t) => t.main && t.id !== here) && s.threads.some((t) => !t.main && t.id === here));
};

/** An agent's own chat (not a project's) is drawn in that agent's colour; "" for every other chat. */
export function chatColour(s: RoomState): string {
  const lead = s.head?.solo ? s.composer?.lead : "";
  // no colour at all beats a wrong one that changes a moment later
  return lead && faceKnown(lead) ? COLOURS[recipe(lead).colour]?.body ?? "" : "";
}

/** The lead, chosen from the tools row: a word with its face. */
function leadPick(s: RoomState, lead: string): VNode {
  return h(
    "button",
    { cls: "lead pick" + (s.pop === "lead" ? " on" : ""), act: "pop", data: { kind: "lead" }, attrs: { type: "button", id: "rm-lead", "aria-label": "Lead: " + nameOf(s, lead), title: "Who leads", "aria-haspopup": "menu", "aria-expanded": String(s.pop === "lead") } },
    face(s, lead, 20),
    s.compName ? h("span", { cls: "ln" }, sayName(s, lead)) : null,
    s.project?.lead === lead ? h("span", { cls: "role" }, "lead") : null,
    icon("down"),
  );
}

/** Who answers when there is nobody to choose between: said by name, and as lead when they lead the project. */
function leadWord(s: RoomState, lead: string): VNode {
  return h("span", { cls: "lead", attrs: { title: nameOf(s, lead) } }, face(s, lead, 20), s.compName ? h("span", { cls: "ln" }, sayName(s, lead)) : null, s.project?.lead === lead ? h("span", { cls: "role" }, "lead") : null);
}

/** What waits in the box. While it goes, the one being stored shows it; if it did not go, it is marked and can be tried again. */
function filesRow(files: File[], up: RoomState["upload"][string] | undefined, sending: boolean): VNode {
  const at = up?.files[up.stored];
  const failed = !sending && !!up?.failed;
  const goes = up?.files.length ?? 0;
  return h(
    "div",
    { cls: "v-chips rm-files" },
    files.map((f, i) => {
      const c = chipOf(f);
      const state = f !== at ? "" : sending ? " going" : failed ? " failed" : "";
      return h(
        "span",
        { cls: "v-chip" + (c.src ? " pic" : "") + state, attrs: { title: c.name } },
        c.src ? h("img", { attrs: { alt: "" }, draw: { kind: "own", paint: (el) => el.setAttribute("src", c.src as string) } }) : null,
        h("span", null, c.name),
        !c.src && c.size ? h("small", null, sizeWords(c.size)) : null,
        sending ? null : h("button", { act: "drop-file", data: { k: String(i) }, attrs: { type: "button", "aria-label": "Remove " + c.name } }, "\u00d7"),
      );
    }),
    sending ? h("span", { cls: "rm-sending", attrs: { role: "status" } }, goes > 1 && up && up.stored < goes ? `Uploading ${up.stored + 1} of ${goes}` : "Sending\u2026") : null,
    failed ? h("button", { cls: "v-again", act: "send-files", attrs: { type: "button" } }, "Try again") : null,
  );
}

function popView(s: RoomState): VNode | null {
  const c = s.composer;
  if (!s.pop || !c || s.pop === "first-lead" || s.pop === "mark" || s.pop === "runs") return null; // those open under the message (side.ts), by the name (project-icon.ts) and by the line under the box
  if (s.pop === "lead")
    return h("div", { cls: "rm-pop left", attrs: { role: "menu", "aria-label": "Who leads" } }, (s.project?.team ?? []).map((id) => h("button", { cls: "opt" + (c.lead === id ? " on" : ""), act: "choose", data: { kind: "lead", id }, attrs: { type: "button", role: "menuitemradio", "aria-checked": String(c.lead === id) } }, face(s, id, 20), nameOf(s, id), c.lead === id ? icon("check") : null)));
  return aiMenu(s);
}

function box(s: RoomState): VNode | null {
  const c = s.composer;
  if (!c) return null;
  // helpers go on after the reply that sent them has ended, so Stop stays while one works
  const working = !!(s.view?.live ?? s.live) || (!s.guest && !!s.crew?.working);
  const thread = s.view?.thread.id ?? "";
  const files = s.files[thread] ?? [];
  const sending = !!s.sending[thread];
  const canSend = !sending && (s.draft.trim() !== "" || files.length > 0);
  const listening = !!s.talk?.on;
  const can = !!s.talk?.can && !s.guest;
  // without a voice key the microphone still stands there: a press says what is missing
  const mic = listening || can || (!!s.talk?.unset && !s.guest);
  // while there is nothing to send, the Send button is the voice button (DESIGN-ONE-LINE part 4)
  const voice = can && !listening && !working && !canSend && !sending;
  const pick = !!c.lead && choosesLead(s);
  const one = inThread(s);
  const who = answerer(s);
  const said = !pick && !!who && !!s.head;
  // the edge takes the colour of who answers while you write
  const edge = who && faceKnown(who) ? COLOURS[recipe(who).colour]?.body : undefined;
  return h(
    "div",
    { cls: "rm-comp v-box" + (one ? " one" : ""), vars: edge ? { "--c": edge } : {} },
    s.view?.thread.hidingOff ? h("div", { cls: "rm-unhid", attrs: { role: "status" } }, HIDING_OFF) : null,
    files.length ? filesRow(files, s.upload[thread], sending) : null,
    quoteLine(s),
    h(
      "div",
      { cls: "cx-words" },
      one && pick ? leadPick(s, c.lead) : who && (one || (!pick && !said)) ? h("span", { cls: "lead", attrs: { title: nameOf(s, who) } }, face(s, who, one ? 20 : 24)) : null,
      h("textarea", { cls: "field", attrs: { id: "rm-field", rows: one ? "1" : "2", placeholder: placeholderFor(s), "aria-label": placeholderFor(s), autocomplete: "off" } }),
    ),
    h(
      "div",
      { cls: "cx-tools" },
      iconButton("attach", "Add files", "plus"),
      one ? null : pick ? leadPick(s, c.lead) : said ? leadWord(s, who) : null,
      h("span", { cls: "cx-gap" }),
      aiButton(s),
      mic ? iconButton("talk", listening ? "Stop listening" : "Talk", "mic", { cls: "mic" + (listening ? " on" : ""), attrs: { id: "rm-mic", "aria-pressed": String(listening), title: listening ? "Stop listening" : "Talk" } }) : null,
      working ? h("button", { cls: "send stop", act: "stop", attrs: { type: "button", "aria-label": "Stop", title: "Stop" } }, icon("stop")) : null,
      voice ? h("button", { cls: "send", act: "voice", attrs: { type: "button", "aria-label": "Voice mode", title: "Voice mode" } }, icon("voice")) : h("button", { cls: "send" + (canSend ? "" : " off"), act: "send", attrs: { type: "button", "aria-label": "Send", title: "Send", ...(canSend ? {} : { "aria-disabled": "true" }) } }, icon("up")),
    ),
    popView(s),
  );
}

/** The one line over the box: why something did not happen, and the press that helps with it. */
function noticeView(s: RoomState, said: string): VNode {
  const again = s.sendFailed && said === s.failedNotice;
  // one button: a failed send keeps Try again, else the server's next step when a press can do it
  const press = again ? undefined : pressIn(said);
  return h(
    "div",
    { cls: "rm-notice", attrs: { role: "status" } },
    press?.text ?? said,
    again ? h("button", { cls: "undo", act: "send", attrs: { type: "button" } }, "Try again") : null,
    said === NO_VOICE ? h("button", { cls: "undo", act: "voice-key", attrs: { type: "button" } }, "Add a key") : null,
    press ? h("button", { cls: "undo", act: "next-press", data: { go: press.kind }, attrs: { type: "button" } }, press.label) : null,
  );
}

/** The computer the newest answer was written on. Nothing when that is not known. */
function wroteOn(s: RoomState): string {
  const who = answerer(s);
  const last = who ? s.view?.messages.findLast((m) => m.k === "m" && m.by === who && !!s.stamps && s.stamps[m.id] !== undefined && s.stamps[m.id] !== "loading") : undefined;
  const stamp = last && s.stamps?.[last.id];
  return stamp && stamp !== "loading" && stamp.on ? stamp.on : "";
}

export function composerView(s: RoomState): VNode {
  const thread = s.view?.thread.id ?? "";
  const asks = waiting(s);
  const boxed = boxAnswer(s)?.ask.id;
  const links = [...invitedViews(s.links, thread), ...offerViews(s.sendOffers, thread)];
  // in a project, any chat that is not its main one is a thread: its asks take the whole column, as drawn
  const inThread = !!s.head && !s.head.solo && !s.threads.some((t) => t.main && t.id === thread);
  return h(
    "footer",
    { cls: "rm-foot", data: { name: String(s.compName) } },
    s.notice ? noticeView(s, s.notice) : null,
    pausedView(s),
    draftView(s, s.own ?? ""),
    asks.length || links.length ? h("div", { cls: inThread ? "rm-asks in-thread" : "rm-asks" }, links, askCards(boxed ? { ...s, boxed } : s, asks)) : null,
    nowView(s),
    compactingLine(s),
    asideView(s),
    s.shorter ? h("div", { cls: "rm-shorter" }, h("button", { cls: "ql", act: "shorter", data: { id: s.shorter.id, name: s.shorter.to }, attrs: { type: "button" } }, "Rename to " + s.shorter.to)) : null,
    box(s),
    h("div", { cls: "rm-under" }, folderNotesLine(s, runsLine(s, placeName(s, wroteOn(s)))), runsMenu(s, wroteOn(s))),
  );
}
