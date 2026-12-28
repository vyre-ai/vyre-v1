// "Open a folder", from Home's box and the Go to menu: the folders used last, and all of them. The rows are the shell's own "open a tool" presses.
import { esc } from "../esc.ts";
import { recentFolders } from "./folder-memory.ts";

/** `up` hangs the menu above the press: `y` is then from the bottom of the screen. */
export function folderMenuHtml(x: number, y: number, icon: string, up = false): string {
  const row = (name: string, id: string): string => `<button data-act="open-tool" data-k="files"${id ? ` data-p="${esc(id)}"` : ""} role="menuitem">${icon}<span>${esc(name)}</span></button>`;
  const recent = recentFolders();
  return `<div class="sg-menu x7-folders" role="menu" aria-label="Open a folder" style="left:${Math.round(x)}px;${up ? "bottom" : "top"}:${Math.round(y)}px;${up ? "top" : "bottom"}:auto;right:auto">`
    + recent.map((f) => row(f.name, f.id)).join("")
    + (recent.length ? `<i class="sep"></i>` : "")
    + row("All folders", "")
    + `</div>`;
}
