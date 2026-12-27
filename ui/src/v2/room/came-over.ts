// The chats that came over from another tool and were filed in this project: one folded line in the list, and a press that goes on with one of them here.
import { dayWord, deviceZone } from "../../../../lib/zones.ts";
import { goOn } from "../go-on.ts";
import type { OldChat } from "../shell/chat-list.ts";
import type { SurfaceData } from "../surface.ts";
import { ago } from "./model.ts";
import { icon } from "./view.ts";
import type { RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export interface CameOver { project: string; chats: OldChat[]; open: boolean; busy?: boolean }

/** Read after the project is on the screen. What can not be read is not offered: the chats themselves are also in the Chats list. */
export async function readCameOver(data: SurfaceData, s: RoomState, repaint: () => void): Promise<void> {
  const project = s.project?.id;
  if (!project) return;
  const chats = (await data.get("room.old_chats", { projectId: project }).catch(() => null)) as OldChat[] | null;
  // the window went to another project meanwhile, or nothing changed on the screen
  if (!chats || s.project?.id !== project || (!chats.length && !s.cameOver)) return;
  s.cameOver = { project, chats, open: s.cameOver?.project === project && s.cameOver.open };
  repaint();
}

/** Go on with one; null while another press is on its way. */
export async function goOnHere(data: SurfaceData, s: RoomState, id: string): Promise<string | null> {
  const c = s.cameOver;
  if (!c || c.busy || !id) return null;
  c.busy = true;
  try {
    const thread = await goOn(id, { space: data.get("session.space"), agent: data.get("room.assistant"), act: (i) => data.act("room.old_chat.continue", i) });
    c.chats = c.chats.filter((x) => x.id !== id);
    return thread;
  } finally {
    c.busy = false;
  }
}

/** The line and, opened, its chats. While a name is typed, only those it fits, and open. */
export function cameOverView(s: RoomState, at: "side" | "menu"): VNode[] {
  const c = s.cameOver;
  if (!c || c.project !== s.project?.id) return [];
  const typed = at === "menu" ? s.menu.filter.trim().toLowerCase() : "";
  const chats = c.chats.filter((x) => !typed || x.title.toLowerCase().includes(typed));
  if (!chats.length) return [];
  const open = c.open || typed !== "";
  const n = h("span", { cls: "n" }, String(chats.length));
  const when = (x: OldChat, say: typeof ago): string => (x.at ? say(x.at, s.now ?? x.at, deviceZone()) : "");
  const press = (x: OldChat, cls: string, ...kids: VNode[]): VNode => h("button", { cls, act: "go-on", data: { id: x.id }, attrs: { type: "button", title: x.title + ". Go on with this chat" } }, ...kids);
  if (at === "side")
    return [
      h("button", { cls: "rm-fold", act: "came-over", attrs: { type: "button", id: "rm-side-came", "aria-expanded": String(open) } }, "Imported", n),
      ...(open ? chats.map((x) => press(x, "rm-srow", h("b", null, x.title), h("span", { cls: "st" }, when(x, dayWord)))) : []),
    ];
  return [
    h("button", { cls: "rm-sec fold", act: "came-over", attrs: { type: "button", "aria-expanded": String(open) } }, "Imported", n, icon("down")),
    ...(open ? chats.map((x) => press(x, "rm-trow", h("span", { cls: "tx" }, h("b", null, x.title)), h("span", { cls: "mv" }, when(x, ago)))) : []),
  ];
}
