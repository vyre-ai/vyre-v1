// The project's own parts of the room: the list at the side, the threads under the message that started them, and who is at work.
import { FILES_LIMIT, filesSentence } from "../files-open.ts";
import { groupThreads, type Groups } from "./model.ts";
import type { Thread } from "./queries.ts";
import { cameOverView } from "./came-over.ts";
import { archiveButton, archivedView } from "./thread-archive-view.ts";
import { canLead } from "./unled.ts";
import { face, faceStack, icon, iconButton } from "./view.ts";
import type { RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

/** From this width the list stands beside the chat; narrower, the threads stay behind the name in the head. */
export const SIDE_AT = 1000;
export const SIDE_PX = 268;

/** The shortcut that hides the list of threads, as this computer writes it. */
export const LIST_KEY = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "") ? "⌘\\" : "Ctrl+\\";

function row(s: RoomState, t: Thread): VNode {
  return h("div", { cls: "rm-sw" }, open(s, t), t.fixed ? null : archiveButton(t));
}

function open(s: RoomState, t: Thread): VNode {
  const cur = s.head?.thread.id === t.id;
  const asks = t.status === "needs";
  return h(
    "button",
    { cls: "rm-srow" + (cur ? " cur" : "") + (asks ? " needs" : ""), act: "beside", data: { id: t.id }, attrs: { type: "button", id: "rm-side-" + t.id, ...(cur ? { "aria-current": "true" } : {}) } },
    h("b", null, t.name),
    faceStack(s, t.faces, 20),
    h("span", { cls: asks ? "st ask" : "st" }, asks && t.question ? t.question : t.state),
  );
}

const count = (n: number | null | undefined): VNode | null => (typeof n === "number" ? h("span", { cls: "n" }, String(n)) : null);

/** Who can open the project's files, with the way to close them. A personal space and a guest are told nothing. */
function filesLine(s: RoomState): VNode | null {
  const f = s.project?.filesOpen;
  if (!f || s.personal || s.guest) return null;
  return h(
    "div",
    { cls: "rm-open" },
    h("p", null, filesSentence(f)),
    f.mayLimit ? h("button", { cls: "rm-link", act: "files-limit", attrs: { type: "button" } }, FILES_LIMIT) : null,
  );
}

function openList(s: RoomState, g: Groups): Array<VNode | null> {
  return [
    g.needs.map((t) => row(s, t)),
    g.active.map((t) => row(s, t)),
    g.needs.length + g.active.length === 0 && !s.opening ? h("div", { cls: "rm-empty" }, "No open threads") : null,
    g.done.length ? h("button", { cls: "rm-fold", act: "side-done", attrs: { type: "button", id: "rm-side-done", "aria-expanded": String(s.sideDone) } }, "Done", h("span", { cls: "n" }, String(g.done.length))) : null,
    s.sideDone ? g.done.map((t) => row(s, t)) : null,
    archivedView(s, "side"),
  ].flat();
}

export function sideView(s: RoomState): VNode {
  const g = groupThreads(s.threads, "");
  const main = s.threads.find((t) => t.main);
  const cur = s.head?.thread.id;
  return h(
    "nav",
    { cls: "rm-side", attrs: { "aria-label": "Threads" } },
    !main && s.opening ? h("button", { cls: "rm-main cur", attrs: { type: "button", disabled: "" } }, "Main chat") : null,
    main ? h("button", { cls: "rm-main" + (cur === main.id ? " cur" : ""), act: "thread", data: { id: main.id }, attrs: { type: "button", id: "rm-side-" + main.id, ...(cur === main.id ? { "aria-current": "true" } : {}) } }, main.name || "Main chat") : null,
    h(
      "div",
      { cls: "rm-sh" },
      h("button", { cls: "rm-shb", act: "side-threads", attrs: { type: "button", id: "rm-side-threads", "aria-expanded": String(!s.threadsFolded) } }, h("span", null, s.threadsFolded ? "Threads, " + (g.needs.length + g.active.length + g.done.length) : "Threads"), icon("down")),
      h("span", { cls: "rm-shr" }, iconButton("list-toggle", "Hide threads", "side", { cls: "rm-lst", attrs: { title: "Hide threads (" + LIST_KEY + ")" } }), iconButton("thread-new", "New thread", "plus")),
    ),
    // folded, a thread that needs you or holds something unread still shows
    s.threadsFolded ? [...g.needs, ...g.active, ...g.done].filter((t) => t.status === "needs" || (t.unread ?? 0) > 0).map((t) => row(s, t)) : openList(s, g),
    cameOverView(s, "side"),
    s.project
      ? h(
          "div",
          { cls: "rm-links" },
          h("button", { cls: "rm-link", act: "files", attrs: { type: "button" } }, "Files", count(s.project.files)),
          h("button", { cls: "rm-link", act: "automations", attrs: { type: "button" } }, "Automations"),
          s.project.noGoal ? h("button", { cls: "rm-link", act: "goal", data: { id: s.project.id }, attrs: { type: "button" } }, "Add a goal") : null,
        )
      : null,
    filesLine(s),
  );
}

/** In the main chat, a thread that was not started from a message stands under the last message said before it began. */
function startedUnder(s: RoomState, t: Thread): string | null {
  const v = s.view;
  const at = t.startedTs;
  if (!v || t.main || at === undefined || !s.threads.some((x) => x.main && x.id === v.thread.id)) return null;
  let found: string | null = null;
  for (const m of v.messages) if (m.k === "m" && m.ts !== undefined && m.ts <= at) found = m.id;
  return found;
}

/** The threads a message started, right under it: who is on it, how it goes, and the question when it waits for you. */
export function kidsView(s: RoomState, messageId: string): VNode | null {
  const here = s.view?.thread.id;
  const kids = s.threads.filter((t) => (t.from ? t.from.message === messageId && t.from.thread === here : startedUnder(s, t) === messageId));
  if (!kids.length) return null;
  return h(
    "div",
    { cls: "rm-kids" },
    kids.map((t) => {
      const who = t.lead ?? t.faces[0];
      return h(
        "button",
        { cls: "rm-kid" + (t.status === "done" ? " dn" : ""), act: "beside", data: { id: t.id }, attrs: { type: "button" } },
        t.status === "done" || !who ? icon("check") : face(s, who, 20),
        h("b", null, t.name),
        h("span", { cls: t.status === "needs" ? "ask" : "" }, t.status === "needs" && t.question ? t.question : t.state),
      );
    }),
  );
}

/** "Mira is testing the form. Otto is timing the page." from the other threads that are at work now. */
export function nowView(s: RoomState): VNode | null {
  if (!s.threads.some((t) => t.main && t.id === s.view?.thread.id)) return null;
  const at = s.threads.filter((t) => !t.main && t.working && t.state);
  if (!at.length) return null;
  const who = at[0]?.lead ?? at[0]?.faces[0];
  // one sentence for each agent, however many threads they are on; those with nothing more to say share one
  const said = new Map<string, string>();
  for (const t of at) {
    const by = t.lead ?? t.faces[0] ?? t.id;
    if (!said.has(by) || / is working$/.test(said.get(by) ?? "")) said.set(by, t.state.replace(/\.$/, ""));
  }
  const all = [...said.values()];
  const plain = all.filter((x) => / is working$/.test(x)).map((x) => x.replace(/ is working$/, ""));
  const names = plain.length > 1 ? plain.slice(0, -1).join(", ") + " and " + plain[plain.length - 1] : (plain[0] ?? "");
  const lines = [...all.filter((x) => !/ is working$/.test(x)), ...(plain.length ? [names + (plain.length > 1 ? " are working" : " is working")] : [])];
  return h("div", { cls: "rm-now" }, who ? face(s, who, 16) : null, h("span", null, lines.map((x) => x + ".").join(" ")));
}

/** Under your message that no agent will answer: nobody leads, and the agents to pick from, opened where you pressed. */
export function unledView(s: RoomState): VNode {
  const open = s.pop === "first-lead";
  const agents = open ? canLead(s) : [];
  const list = agents.length
    ? agents.map((a) => h("button", { cls: "opt", act: "choose", data: { kind: "first-lead", id: a.id }, attrs: { type: "button", role: "menuitem" } }, face(s, a.id, 20), a.name))
    : h("div", { cls: "rm-empty" }, "No agents yet");
  return h(
    "div",
    { cls: "rm-unled" },
    h("button", { cls: "ql", act: "pop", data: { kind: "first-lead" }, attrs: { type: "button", id: "rm-unled", "aria-haspopup": "menu", "aria-expanded": String(open) } }, "Nobody leads this project. Pick a lead"),
    open ? h("div", { cls: "rm-pop here", attrs: { role: "menu", "aria-label": "Pick a lead" } }, list) : null,
  );
}

/** Under your message when the project has a lead by now, who was not asked yet: one press asks them. */
export function unaskedView(s: RoomState, agent: string): VNode {
  const name = s.people.get(agent)?.name ?? "the lead";
  return h("div", { cls: "rm-unled" }, h("button", { cls: "ql", act: "choose", data: { kind: "ask-lead" }, attrs: { type: "button", id: "rm-unasked" } }, "Ask " + name + " to answer"));
}
