// The menu on a right click, ported from prototypes/next-things. Delete asks in the same place, and says what will happen.
import { esc } from "../esc.ts";
import { FOLDER } from "./view.ts";
import type { Node } from "./queries.ts";

export interface MenuState {
  node: Node;
  x: number;
  y: number;
  mode: "main" | "move" | "sure";
  /** Where it can be moved to, once read. */
  to?: readonly { id: string; name: string }[];
}

/** Only folders and files that are not kept in place by the product can be renamed, moved or deleted. */
export const movable = (n: Node): boolean => (n.kind === "folder" || n.kind === "file") && !n.fixed;

const item = (a: string, text: string, extra = ""): string => `<button role="menuitem" data-a="${a}"${extra}>${text}</button>`;

export function menuHtml(m: MenuState, finding: boolean): string {
  const at = ` style="left:${m.x}px;top:${m.y}px"`;
  if (m.mode === "sure")
    return `<div class="mn7" role="alertdialog" aria-label="Delete"${at}><p>Delete ${esc(m.node.name)}? It is kept for 30 days.</p>${item("m-yes", "Delete")}${item("m-no", "Cancel")}</div>`;
  if (m.mode === "move") {
    const list = m.to ? m.to.map((d) => item("m-to", `${FOLDER}<span>${esc(d.name)}</span>`, ` data-id="${esc(d.id)}" data-name="${esc(d.name)}"`)).join("") || "<p>There is no other folder yet.</p>" : "<p>Looking.</p>";
    return `<div class="mn7" role="menu" aria-label="Move to"${at}><p>Move to</p>${list}</div>`;
  }
  const own = movable(m.node);
  return `<div class="mn7" role="menu"${at}>${item("m-open", "Open")}${own ? item("m-rename", "Rename") + item("m-move", "Move to") + item("m-share", "Share") : ""}${finding && own ? item("m-show", "Show its folder") : ""}${own ? item("m-delete", "Delete") : ""}</div>`;
}
