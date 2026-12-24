// When someone else changes a cell a person is editing, the person's text stays and a quiet line says what the other value is, with a way to take it.
import { el } from "./draw.ts";
import type { EditState } from "./model.ts";

/** "<by> changed this to <value>" with Keep mine and Take theirs. Text is set as text. */
export function drawClash(ed: EditState): HTMLElement | null {
  const c = ed.clash;
  if (!c) return null;
  const box = el("div", "tb-clash");
  box.setAttribute("role", "status");
  box.append(el("span", "tb-cl", `${c.by} changed this to ${c.shown || "empty"}`));
  const keep = el("button", "tb-pb", "Keep mine");
  keep.type = "button";
  keep.dataset["a"] = "keep";
  const take = el("button", "tb-pb", "Take theirs");
  take.type = "button";
  take.dataset["a"] = "take";
  box.append(keep, take);
  return box;
}
