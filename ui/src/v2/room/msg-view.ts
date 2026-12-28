// A message's own buttons, its menu, the box for editing it, the words it answers and the Undo where a deleted one was. msg.ts says what they do.
import { withOlder } from "./find.ts";
import { h, outline } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { ForwardTarget, Message } from "./queries.ts";
import { icon, nameOf } from "./view.ts";
import type { RoomState } from "./view.ts";

type Said = Extract<Message, { k: "m" }>;

const button = (act: string, label: string, glyph: string, id: string, extra = ""): VNode =>
  h(
    "button",
    { cls: "ib" + extra, act, data: { id }, attrs: { type: "button", "aria-label": label, title: label } },
    icon(glyph),
  );

// a name of its own, so the focus stays on it when the chat redraws
const named = (v: VNode, id: string): VNode => ({ ...v, attrs: { ...v.attrs, id } });
const opt = (act: string, label: string, data: Record<string, string>): VNode =>
  h("button", { cls: "opt", act, data, attrs: { type: "button", role: "menuitem" } }, label);

const listNames = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? "") : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** Who can open the chat this message would land in. */
function forwardWho(s: RoomState, c: ForwardTarget): string {
  if (c.open === "space") return "Everyone in the company can read it";
  if (c.open === "project") return "Everyone in the project can read it";
  const ids = [...new Set([s.me, ...c.readers].filter((id) => id !== ""))];
  if (ids.length <= 1) return "Only you can read it";
  return "Read by " + listNames(ids.map((id) => nameOf(s, id)));
}

const forwardRow = (s: RoomState, id: string, c: ForwardTarget): VNode => {
  const who = forwardWho(s, c);
  return h(
    "button",
    { cls: "opt rm-fwd", act: "msgsend", data: { id, to: c.id, name: c.name }, attrs: { type: "button", role: "menuitem", "aria-label": c.name + ": " + who } },
    h("span", { cls: "rm-fwdname" }, c.name),
    h("span", { cls: "rm-fwdwho" }, who),
  );
};

function menu(s: RoomState, m: Said, mine: boolean): VNode {
  const chats = s.msg?.menu?.chats;
  const id = m.id;
  const rows =
    chats === undefined
      ? [
          mine ? opt("msgedit", "Edit", { id }) : null,
          opt("msgforward", "Forward", { id }),
          opt("msgpin", m.pinned ? "Unpin" : "Pin", { id }),
          opt("msgtask", "Make a task", { id }),
          opt("msglink", "Copy link", { id }),
          opt("continue", "Continue in a new thread", { id }),
          mine ? opt("msgdel", "Delete", { id }) : null,
        ]
      : chats === null
        ? [outline(3)]
        : chats.length
          ? chats.map((c) => forwardRow(s, id, c))
          : [h("p", { cls: "rm-empty" }, "No other chats yet.")];
  // each line has a name of its own, so the focus stays on it when the chat redraws
  const lines = rows.filter((r): r is VNode => r !== null).map((r, i) => (r.act ? { ...r, attrs: { ...r.attrs, id: "rm-mi-" + i } } : r));
  return h(
    "div",
    { cls: "rm-mmenu", attrs: { role: "menu", "aria-label": chats === undefined ? "Message" : "Forward to" } },
    lines,
  );
}

/** Copy, heart, reply and more. It shows on pointing; a heart somebody gave stays in sight. */
export function msgBar(s: RoomState, m: Said, mine: boolean): VNode {
  const hearts = m.hearts ?? [];
  const given = hearts.includes(s.me);
  const who = hearts.map((i) => (i === s.me ? "you" : nameOf(s, i))).join(", ");
  // everything behind More on another person's or an agent's message is a member's, so a guest has nothing to open there
  const more = !s.guest || mine;
  const open = more && s.msg?.menu?.id === m.id;
  const heart = h(
    "button",
    {
      cls: "ib rm-heart" + (given ? " on" : "") + (hearts.length ? " kept" : " mt"),
      act: "heart",
      data: { id: m.id },
      attrs: {
        type: "button",
        "aria-pressed": String(given),
        "aria-label": "Heart",
        title: hearts.length ? "Heart from " + who : "Heart",
      },
    },
    icon("heart"),
  );
  const quiet = open ? " on" : " mt";
  const reading = s.read?.now === m.id;
  const aloud = s.read?.can && !s.guest && m.seq !== undefined && m.text.trim() !== "" ? button("readaloud", reading ? "Stop reading" : "Read aloud", "sound", m.id, reading ? " on" : quiet) : null;
  return h("div", { cls: "rm-bar" }, button("mcopy", "Copy", "copy", m.id, quiet), heart, button("reply", "Reply", "reply", m.id, quiet), aloud, more ? named(button("msgmenu", "More", "more", m.id, quiet), "rm-more-" + m.id) : null, open ? menu(s, m, mine) : null);
}

/** The words a reply answers, one line above it. */
export function quoted(s: RoomState, id: string): VNode {
  const of = withOlder(s.back, s.view?.messages ?? []).find((x) => x.id === id);
  const words = of?.k === "m" && !s.msg?.gone[id] ? nameOf(s, of.by) + ": " + of.text : "An earlier message";
  return h("div", { cls: "rm-quoted" }, words);
}

/** The line above the writing box while answering one message. */
export function quoteLine(s: RoomState): VNode | null {
  const q = s.msg?.quote;
  if (!q || q.thread !== s.view?.thread.id) return null;
  return h(
    "div",
    { cls: "rm-quote" },
    quoted(s, q.id),
    h(
      "button",
      {
        act: "quotecancel",
        attrs: { type: "button", "aria-label": "Do not reply to it", title: "Do not reply to it" },
      },
      "\u00d7",
    ),
  );
}

export const editing = (s: RoomState, m: Said): boolean =>
  s.msg?.edit?.id === m.id && s.msg.edit.thread === s.view?.thread.id;

export function editBox(why?: string): VNode {
  return h(
    "div",
    { cls: "rm-edit" },
    h("textarea", { cls: "field", attrs: { id: "rm-edit", rows: "3", "aria-label": "Edit your message" } }),
    why ? h("div", { cls: "rm-editwhy", attrs: { role: "alert" } }, why) : null,
    h(
      "div",
      { cls: "rm-editrow" },
      h("button", { cls: "undo", act: "editcancel", attrs: { type: "button" } }, "Cancel"),
      h("button", { cls: "undo", act: "editsave", attrs: { type: "button" } }, "Save"),
    ),
  );
}

/** Where a deleted message was: Undo while there is still time, then nothing. */
export function goneRow(s: RoomState, id: string): VNode | null {
  if (s.msg?.gone[id]?.sent) return null;
  return h(
    "div",
    { cls: "rm-undo", data: { mk: "gone-" + id }, attrs: { role: "status" } },
    "Message deleted.",
    h("button", { cls: "undo", act: "msgundo", data: { id }, attrs: { type: "button" } }, "Undo"),
  );
}
