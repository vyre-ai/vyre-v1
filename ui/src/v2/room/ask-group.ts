// Asks that carry the same group word are one card. Each item opens to its full text, any can be left out, and the button counts what is left.
// A yes covers only items drawn on the card whose last line was in view there (read-gate.ts), in the exact version shown, and sends one answer for each.
// The word is the server's: the screen never makes a group itself.
import type { Asks } from "./asks.ts";
import type { HoldView } from "./hold.ts";
import type { Message } from "./queries.ts";
import { vak } from "./vak.ts";
import { askBy, changedChip, holdDetail, icon, nameOf } from "./view.ts";
import type { CardState, RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;

/** One card above the box: a request alone, or several that share a word. */
export interface Entry {
  id: string;
  /** the server's word it shares, or could */
  word?: string;
  asks: Ask[];
}

const wordOf = (s: CardState, a: Ask): string | null => {
  const v = a.task ? s.holds[a.task] : undefined;
  // one that stood alone in front of the person is not swept into a card of several when more like it arrive
  if (s.docked?.alone[a.id]) return null;
  if (!v?.group || a.q || a.plan || a.install || a.chrome || a.need || a.connect || a.access || a.voice || a.turnOn || a.price) return null;
  // words the person typed into a mail belong to its own card, or the group's yes would leave them behind
  return s.edits?.[a.task!] ? null : v.group;
};

/** The cards to draw, in the order their first request came. */
export function entries(s: CardState, asks: Ask[]): Entry[] {
  const by = new Map<string, Ask[]>();
  for (const a of asks) {
    const word = wordOf(s, a);
    if (word) by.set(word, [...(by.get(word) ?? []), a]);
  }
  const out: Entry[] = [];
  for (const a of asks) {
    const word = wordOf(s, a);
    const group = word ? by.get(word)! : [];
    if (group.length < 2) out.push({ id: a.id, asks: [a], ...(word ? { word } : {}) });
    else if (group[0] === a) out.push({ id: "grp:" + word, asks: group, word: word! });
  }
  return out;
}

/** The end of its words was in view, in the version it has now. */
const read = (s: CardState, task: string): boolean => s.seen?.[task] !== undefined && s.seen[task] === s.holds[task]?.ver;

/** What one card covers: the items neither left out nor ended. `folded` is how many of them were not read to their end in this version and stand closed; the open ones are held by read-gate.ts. */
function covered(s: CardState, asks: Ask[]): { tasks: string[]; folded: number } {
  const tasks = asks.map((a) => a.task!).filter((t) => !s.left?.[t] && !s.holds[t]!.gone);
  return { tasks, folded: tasks.filter((t) => !read(s, t) && !s.opened?.[t]).length };
}

function item(s: CardState, a: Ask): VNode {
  const task = a.task!;
  const v: HoldView = s.holds[task]!;
  const out = !!s.left?.[task];
  const open = !!s.opened?.[task];
  const name = v.to.join(", ") || v.question;
  const sub = v.subject ?? v.body?.split("\n")[0] ?? v.what;
  const why = v.gone;
  return h(
    "div",
    { cls: "gitem" + (out || v.gone ? " out" : ""), data: { key: "item:" + task, item: task, ver: v.ver ?? "" } },
    h(
      "div",
      { cls: "ghead" },
      h("button", { cls: "gopen", act: "gopen", data: { id: task }, attrs: { type: "button", "aria-expanded": String(open) } }, h("strong", null, name), sub ? h("span", null, sub) : null),
      v.changed ? changedChip() : null,
      v.gone ? null : h("button", { cls: "gleave", act: "gleave", data: { id: task }, attrs: { type: "button", "aria-label": `${out ? "Put back" : "Leave out"} ${name}` } }, out ? "Put back" : "Leave out"),
    ),
    open ? h("div", { cls: "gfull" }, v.what ? h("span", null, v.what) : null, holdDetail(v, true, null).node) : null,
    why ? h("p", { cls: "askwhy", attrs: { role: "status" } }, why) : null,
  );
}

function title(s: CardState, asks: Ask[]): string {
  const all = asks.map((a) => s.holds[a.task!]!);
  return `${asks.length} ${all.every((v) => v.posts) ? "posts" : all.every((v) => v.emails) ? "emails" : "messages"} to review`;
}

export function groupView(s: CardState, e: Entry): VNode {
  const by = e.asks[0]!.by;
  const { tasks, folded } = covered(s, e.asks);
  const n = tasks.length;
  const verb = tasks.length && tasks.every((t) => s.holds[t]!.posts) ? "Post" : "Send";
  // the exact items and versions this button stands for: the key makes a new button when any of them differ, so a press begun on the old one does nothing
  const covers = tasks.map((t) => `${t}@${s.holds[t]!.ver}`).join(" ");
  const off = (label: string): VNode => h("button", { cls: "do", attrs: { type: "button", disabled: "" } }, label);
  const yes = !n
    ? off(verb + " 0")
    : folded
      ? h("button", { cls: "do", act: "gread", data: { key: "read:" + covers, id: e.id }, attrs: { type: "button" } }, `Show all ${n}`)
      : h("button", { cls: "do", act: "gyes", data: { key: "yes:" + covers, id: e.id, answer: "yes", covers }, attrs: { type: "button" } }, `${verb} ${n}`);
  const card = h(
    "div",
    { cls: "askc", data: { key: e.id, ask: e.id } },
    askBy(s, by),
    h(
      "div",
      null,
      h("b", null, title(s, e.asks)),
      h("div", { cls: "askwords", attrs: { tabindex: "0" } }, e.asks.map((a) => item(s, a))),
      e.asks
        .filter((a) => !s.holds[a.task!]!.gone && s.failed?.[a.task!])
        .map((a) => h("p", { cls: "askwhy", data: { key: "failed:" + a.task }, attrs: { role: "status" } }, `${s.holds[a.task!]!.to.join(", ") || s.holds[a.task!]!.question}. ${s.failed![a.task!]}`)),
      h(
        "div",
        { cls: "prb" },
        yes,
        h("button", { cls: "do", data: { readon: "1" }, attrs: { type: "button", hidden: "" } }, "Read to the end"),
        n ? h("button", { cls: "undo", act: "gno", data: { id: e.id, answer: "no", covers }, attrs: { type: "button" } }, "No") : null,
      ),
    ),
    mayPutAway(s, e.asks) ? h("button", { cls: "x qaway", act: "gaway", data: { id: e.id }, attrs: { type: "button", "aria-label": "Set all aside", title: "Set all aside" } }, icon("close")) : null,
  );
  const drawn = vak(card, by, nameOf(s, by), e.asks.some((a) => s.holds[a.task!]!.urgent));
  return { ...drawn, cls: drawn.cls + " askgroup" };
}

/** The cross says all, so it shows only when every ask that still waits can be set aside by this person. */
function mayPutAway(s: RoomState, asks: Ask[]): boolean {
  const open = asks.map((a) => s.holds[a.task!]!).filter((v) => !v.gone);
  return open.length > 0 && open.every((v) => v.mine);
}

export const GROUP_PRESSES: ReadonlySet<string> = new Set(["gopen", "gleave", "gread", "gyes", "gno", "gaway"]);

/** A press on a group card. True when answers went and the chat should be read again. */
export async function groupPress(name: string, data: Record<string, string | undefined>, s: RoomState, waits: Ask[], asks: Pick<Asks, "answer" | "putAway">, thread: string, repaint: () => void): Promise<boolean> {
  const id = data["id"] ?? "";
  if (name === "gopen" || name === "gleave") {
    const v = s.holds[id];
    if (!v) return false;
    if (name === "gleave") (s.left ??= {})[id] = !s.left?.[id];
    else (s.opened ??= {})[id] = !s.opened?.[id];
    repaint();
    return false;
  }
  const group = entries(s, waits).find((e) => e.id === id && e.asks.length > 1);
  if (!group) return false;
  if (name === "gread") {
    for (const t of covered(s, group.asks).tasks) (s.opened ??= {})[t] = true;
    repaint();
    return false;
  }
  if (name === "gaway") {
    for (const a of group.asks) await asks.putAway(thread, a);
    return true;
  }
  const yes = name === "gyes";
  for (const pair of (data["covers"] ?? "").split(" ").filter(Boolean)) {
    const [task = "", ver] = pair.split("@");
    const ask = group.asks.find((a) => a.task === task);
    if (!ask || s.left?.[task]) continue;
    delete s.failed?.[task];
    let said: string | null;
    if (yes && s.holds[task]?.ver !== ver) said = "This changed. Read it again, then send it.";
    else if (yes && !read(s, task)) said = "Read it to the end first, then send it.";
    else {
      // one answer for each: what one of them says never stops the others
      try {
        said = await asks.answer(thread, ask, yes);
      } catch (e) {
        said = e instanceof Error ? e.message : "It did not go.";
      }
    }
    if (said) (s.failed ??= {})[task] = (yes ? "Not sent: " : "Not answered: ") + said;
  }
  repaint();
  return true;
}
