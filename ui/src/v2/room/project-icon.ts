// The project icon beside its name, and the grid to pick another. Only who leads the project may press it; the server checks again when it is saved.
import { MARK_PATHS } from "../../ProjectMark/paths.ts";
import { PROJECT_MARKS, type ProjectMark } from "../../../../lib/project-marks.ts";
import { h, type VNode } from "./vnode.ts";
import type { RoomState } from "./view.ts";

// no icon, or one this screen does not know yet, is drawn as the folder
const known = (mark: string | undefined): ProjectMark => ((PROJECT_MARKS as readonly string[]).includes(mark ?? "") ? (mark as ProjectMark) : "folder");
const title = (mark: ProjectMark): string => mark[0]!.toUpperCase() + mark.slice(1);
const leads = (s: RoomState): boolean => !!s.project?.managers?.includes(s.me);
const draw = (mark: ProjectMark): VNode => h("svg", { svg: true, cls: "i", attrs: { viewBox: "0 0 16 16", "aria-hidden": "true" } }, MARK_PATHS[mark].map((d) => h("path", { svg: true, attrs: { d } })));

export function markButton(s: RoomState): VNode | null {
  const p = s.project;
  if (!p) return null;
  const now = known(p.mark);
  if (!leads(s)) return h("span", { cls: "rm-picon", attrs: { role: "img", "aria-label": "Project icon, " + title(now), title: title(now) } }, draw(now));
  return h("button", { cls: "rm-picon" + (s.pop === "mark" ? " on" : ""), act: "pop", data: { kind: "mark" }, attrs: { type: "button", id: "rm-picon", "aria-label": "Change the project icon, now " + title(now), title: "Project icon", "aria-haspopup": "menu", "aria-expanded": String(s.pop === "mark") } }, draw(now));
}

export function markPicker(s: RoomState): VNode | null {
  if (s.pop !== "mark" || !s.project || !leads(s)) return null;
  const now = known(s.project.mark);
  return h("div", { cls: "rm-pop rm-marks", attrs: { role: "menu", "aria-label": "Project icon" } }, PROJECT_MARKS.map((m) => h("button", { cls: "opt" + (m === now ? " on" : ""), act: "choose", data: { kind: "mark", id: m }, attrs: { type: "button", role: "menuitemradio", "aria-checked": String(m === now), "aria-label": title(m), title: title(m) } }, draw(m))));
}
