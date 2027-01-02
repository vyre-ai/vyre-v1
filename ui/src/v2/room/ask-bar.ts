// A plain yes or no as one slim bar on top of the message box: hold it, or hold Space, until it fills. ask-hold.ts listens, ask-water.ts paints.
// Only a request on a closed list becomes a bar (`slim`, set in hold.ts), and only when its every word fits: today a delete whose real name the server looked up.
// A new kind of action is a card until somebody has checked it and put it on that list.
import { COLOURS, recipe } from "../faces/shapes.ts";
import type { HoldView } from "./hold.ts";
import { changedChip, oldValues } from "./view.ts";
import type { Message } from "./queries.ts";
import { face, icon } from "./view.ts";
import type { RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;

/** More than this is read on a card. */
const MOST_WORDS = 120;
const MOST_ROWS = 2;
/** The hold when the server named none (gate.hold_time.set keeps a person's own), and the least there is. There is no most. */
const HOLD_SECONDS = 5;
const LEAST_SECONDS = 3;

/** Parts of a request that need a card to be read or answered. */
const needsCard = (v: HoldView): boolean =>
  !!(v.unsure || v.need || v.connect || v.voice || v.access || v.yes || v.to.length || v.copies?.length || v.subject || v.body || v.address || v.diff || v.needsFile || v.needsKey || v.note || v.mail) || v.rows.length > MOST_ROWS;

export interface BarWords {
  title: string;
  sub: string;
  /** the whole request, as the card would ask it */
  whole: string;
  /** its task is marked urgent: said before the title, as on a card */
  urgent?: true;
}

/** What the bar says, or null when this ask needs its card. */
export function barWords(s: RoomState, a: Ask): BarWords | null {
  if (s.guest || a.q || a.install || a.need || a.connect || a.access || a.voice || a.chrome || a.plan || a.in || a.turnOn) return null;
  const v = a.task ? s.holds[a.task] : undefined;
  if (!v?.slim || needsCard(v) || !a.no || !/^(Allow|Approve)$/.test(a.yes)) return null;
  const sub = [v.what, a.price, ...v.rows.map((r) => `${r.label}: ${r.text}`), v.when].filter(Boolean).join(" \u00b7 ");
  const whole = (v.urgent ? "Urgent. " : "") + (sub ? `${v.question}. ${sub}` : v.question);
  if (whole.length > MOST_WORDS || whole.includes("\n")) return null;
  const act = / wants to (.+)$/.exec(v.question)?.[1] ?? v.question;
  return { title: act.charAt(0).toUpperCase() + act.slice(1), sub, whole, ...(v.urgent ? { urgent: true as const } : {}) };
}

export function askBar(s: RoomState, a: Ask): VNode | null {
  const words = barWords(s, a);
  if (!words) return null;
  const key = { key: "bar:" + a.id, bar: a.id };
  const colour = COLOURS[recipe(a.by).colour]?.body;
  const vars = colour ? { vars: { "--vk": colour } } : {};
  const who = h("span", { cls: "who" }, face(s, a.by, 28, "needs"));
  if (s.askNo?.id === a.id)
    return h(
      "div",
      { cls: "askbar refused", ...vars, data: key, attrs: { role: "group", "aria-label": "Not done" } },
      who,
      h("div", { cls: "tx", attrs: { role: "status" } }, h("b", null, "Not done")),
      s.askNo.sent ? null : h("button", { cls: "x word", act: "askundo", data: { id: a.id }, attrs: { type: "button" } }, "Undo"),
    );
  const gone = s.holds[a.task!]?.gone;
  if (gone) {
    const dead = (cls: string, label: string): VNode => h("button", { cls, attrs: { type: "button", disabled: "" } }, label);
    return h(
      "div",
      { cls: "askbar gone", ...vars, data: key, attrs: { role: "group", "aria-label": gone } },
      who,
      h("div", { cls: "tx" }, h("b", null, words.title), h("span", { attrs: { role: "status" } }, gone)),
      dead("press", "Hold"),
      dead("x word", "No"),
    );
  }
  const v = s.holds[a.task!]!;
  const careful = !!a.price || !!v.forever;
  return h(
    "div",
    { cls: "askbar" + (careful ? " careful" : ""), ...vars, data: { ...key, ms: String(Math.max(LEAST_SECONDS, v.holdSeconds ?? HOLD_SECONDS) * 1000), ver: String(v.changed ?? 0) }, attrs: { role: "group", "aria-label": words.whole } },
    who,
    h("div", { cls: "tx" }, v.changed ? changedChip() : null, h("b", null, words.urgent ? h("em", { cls: "urg" }, "Urgent") : null, words.urgent ? " " : null, words.title), words.sub ? h("span", null, words.sub) : null, oldValues(v.was ?? [])),
    h("button", { cls: "press", data: { holdkey: "1" }, attrs: { type: "button", "aria-label": `Hold to allow: ${words.whole}` } }, h("span", null, "Hold"), h("kbd", { attrs: { "aria-hidden": "true" } }, "space")),
    h("button", { cls: "x word", act: "askno", data: { id: a.id }, attrs: { type: "button", "aria-label": `No: ${words.whole}` } }, "No"),
    s.holds[a.task!]?.mine ? h("button", { cls: "x", act: "qaway", data: { id: a.id }, attrs: { type: "button", "aria-label": "Set aside", title: "Set aside" } }, icon("close")) : null,
  );
}
