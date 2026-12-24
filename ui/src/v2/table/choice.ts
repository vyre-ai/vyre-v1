// Type-ahead for a choice cell: while the cell is open, typing narrows the list of choices, the arrows move through it and Return picks. Values are set as text.
import { el } from "./draw.ts";
import type { EditState, Model } from "./model.ts";
import type { TableColumn } from "./types.ts";

/** The choices that match what was typed (all of them until typing begins), those that start with it first. */
export function matches(col: TableColumn, ed: EditState): string[] {
  const all = col.choices ?? [];
  const t = ed.typed ? ed.value.trim().toLowerCase() : "";
  if (!t) return [...all];
  return [...all.filter((c) => c.toLowerCase().startsWith(t)), ...all.filter((c) => !c.toLowerCase().startsWith(t) && c.toLowerCase().includes(t))];
}

/** The list under the field: one button for each choice that matches, the highlighted one marked. */
export function drawChoices(list: HTMLElement, col: TableColumn, ed: EditState): void {
  const found = matches(col, ed);
  ed.pick = found.length ? Math.max(0, Math.min(ed.pick, found.length - 1)) : -1;
  list.replaceChildren(
    ...(found.length
      ? found.map((c, i) => {
          const b = el("button", `tb-opt${i === ed.pick ? " on" : ""}`, c);
          b.type = "button";
          b.tabIndex = -1;
          b.dataset["a"] = "opt";
          b.dataset["v"] = c;
          b.setAttribute("role", "option");
          b.setAttribute("aria-selected", String(i === ed.pick));
          return b;
        })
      : [el("span", "tb-opt none", "Nothing matches.")]),
  );
}

/** The field and its list for a choice cell with type-ahead. */
export function drawChoiceEditor(col: TableColumn, ed: EditState, cell: HTMLElement): HTMLInputElement {
  const i = el("input", "tb-ed");
  i.type = "text";
  i.value = ed.value;
  i.autocomplete = "off";
  i.spellcheck = false;
  i.setAttribute("role", "combobox");
  i.setAttribute("aria-autocomplete", "list");
  i.setAttribute("aria-expanded", "true");
  const list = el("div", "tb-opts");
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", col.title);
  drawChoices(list, col, ed);
  cell.append(i, list);
  return i;
}

/** The text a pick or Return writes: the highlighted match, or nothing when none matches. */
export function pickedChoice(col: TableColumn, ed: EditState): string | null {
  const found = matches(col, ed);
  return found[ed.pick < 0 ? 0 : ed.pick] ?? null;
}

/** Typing changed the field: narrow the list in place (the field keeps its focus). */
export function typed(m: Model, root: HTMLElement): void {
  const ed = m.edit;
  const col = ed ? m.cols.find((c) => c.key === ed.key) : undefined;
  const list = root.querySelector<HTMLElement>(".tb-opts");
  if (!ed || !col || !list) return;
  ed.typed = true;
  ed.pick = 0;
  drawChoices(list, col, ed);
}

/** The arrows move the highlight. True when the key was used. */
export function moveChoice(m: Model, root: HTMLElement, dir: 1 | -1): boolean {
  const ed = m.edit;
  const col = ed ? m.cols.find((c) => c.key === ed.key) : undefined;
  const list = root.querySelector<HTMLElement>(".tb-opts");
  if (!ed || !col || !list) return false;
  const n = matches(col, ed).length;
  if (!n) return true;
  ed.pick = (Math.max(0, ed.pick) + dir + n) % n;
  drawChoices(list, col, ed);
  list.querySelector(".tb-opt.on")?.scrollIntoView({ block: "nearest" });
  return true;
}
