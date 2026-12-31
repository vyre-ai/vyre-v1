// The one breadcrumb: after the Vyre mark, the names that lead to what is on screen. The arrow before a name opens what stands beside it; the name opens the thing.
// Pure markup; every value from data goes through esc().
import { esc } from "../esc.ts";

export interface Step {
  name: string;
  /** The longer words of the same thing, shown when the pointer rests on it. */
  full?: string | undefined;
  /** What a press on the name does: a shell action and its id. Without it the name is words. */
  act?: string | undefined;
  id?: string | undefined;
  /** The menu behind the arrow before this name (a key of path-rows.ts). Without it the arrow is only a mark. */
  menu?: string | undefined;
}

const CHEV = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`;

export const arrow = (menu: string | undefined, label: string): string =>
  menu
    ? `<button class="x7-sep x7-arrow" data-act="path-menu" data-id="${esc(menu)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(label)}" title="${esc(label)}">${CHEV}</button>`
    : `<span class="x7-sep" aria-hidden="true">${CHEV}</span>`;

function nameHtml(s: Step, here: boolean): string {
  const cur = here ? ` aria-current="page"` : "";
  const full = s.full && s.full !== s.name ? `, ${s.full}` : "";
  if (!s.act) return `<span class="x7-crumb" title="${esc(s.full ?? s.name)}"${cur}><bdi>${esc(s.name)}</bdi></span>`;
  const rename = s.act === "retitle";
  return `<button class="x7-crumb${rename ? " x7-retitle" : ""}" data-act="${esc(s.act)}" data-id="${esc(s.id ?? "")}" title="${esc(rename ? "Rename" : "Open " + s.name + full)}"${cur}><bdi>${esc(s.name)}</bdi></button>`;
}

/** `after`: the menu of what is inside the last name, when there is something inside. */
export function pathHtml(steps: readonly Step[], after?: string, chat = false): string {
  if (!steps.length) return "";
  const parts = steps.map((s, i) => arrow(s.menu, i ? "Go to something else in " + steps[i - 1]!.name : "Go to") + nameHtml(s, i === steps.length - 1));
  if (after) parts.push(arrow(after, "Go to something in " + steps.at(-1)!.name));
  return `<nav class="x7-path${chat ? " x7-ofchat" : ""}${steps.length > 1 ? " x7-deep" : ""}" aria-label="Where you are">${parts.join("")}</nav>`;
}
