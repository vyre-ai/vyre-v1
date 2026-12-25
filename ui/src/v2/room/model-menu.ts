// The chat's model menu: the shared model list inside the popup under the message box, its keys and where the cursor goes.
import { pickerKey, pickerView } from "../model-picker.ts";
import { recentModels } from "../recent-models.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { RoomState } from "./view.ts";

export function modelMenu(s: RoomState, under: VNode | null): VNode {
  const models = s.composer?.models ?? [];
  const list = pickerView({ models, current: s.model, recent: recentModels(), find: s.picker?.find ?? "", all: s.picker?.all ?? false }, { findId: "rm-find", menu: true, pick: (id) => ({ act: "choose", data: { kind: "model", id } }), all: { act: "allmodels" } });
  const search = list.children.some((c) => typeof c !== "string" && c.tag === "input");
  return h("div", { cls: "rm-pop" + (search ? " search" : ""), attrs: { role: search ? "dialog" : "menu", "aria-label": "Model" } }, list, under);
}

/** The menu hangs above the message box, which grows with what is written: its height is the room really left under the top bar. */
export function fitPicker(root: Element): void {
  const pop = root.querySelector(".v2-model-picker")?.parentElement;
  if (!pop) return;
  const bar = root.ownerDocument.querySelector(".sg-top")?.getBoundingClientRect().bottom ?? 0;
  // its foot stays where it is whatever its height is, so this can be measured again without clearing first
  const tall = `${Math.max(120, Math.min(420, pop.getBoundingClientRect().bottom - Math.max(0, bar) - 8))}px`;
  pop.style.maxHeight = tall;
  if (pop.classList.contains("search")) pop.style.height = tall;
}

/** The search field, else the model in use. A touch screen is not given the field: its keyboard would cover the list. */
export function focusPicker(root: Element): void {
  const touch = root.ownerDocument.defaultView?.matchMedia?.("(pointer: coarse)").matches;
  const to = (touch ? null : root.querySelector<HTMLElement>(".v2-model-picker input")) ?? root.querySelector<HTMLElement>('.v2-model-picker [aria-checked="true"]') ?? root.querySelector<HTMLElement>(".v2-model-picker button");
  to?.focus({ preventScroll: true });
}

/** Keys pressed in the open menu, or on the button that opened it. */
export function pickerPress(root: Element, e: KeyboardEvent): boolean {
  const picker = root.querySelector(".v2-model-picker");
  const t = e.target instanceof Element ? e.target : null;
  return !!picker && !!t && (picker.contains(t) || t.getAttribute("data-kind") === "model") && pickerKey(picker, e);
}
