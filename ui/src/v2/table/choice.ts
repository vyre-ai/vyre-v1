// Type-ahead for a choice cell: while the cell is open, typing narrows the list of choices, the arrows move through it and Return picks. Values are set as text.
import { el } from "./draw.ts";
import type { EditState, Model } from "./model.ts";
import type { TableColumn, TableRow } from "./types.ts";

/** The choices that match what was typed (all of them until typing begins), those that start with it first. */
export function matches(col: TableColumn, ed: EditState): string[] {
  const all = col.choices ?? [];
  const t = ed.typed ? ed.value.trim().toLowerCase() : "";
  if (!t) return [...all];
  return [...all.filter((c) => c.toLowerCase().startsWith(t)), ...all.filter((c) => !c.toLowerCase().startsWith(t) && c.toLowerCase().includes(t))];
}

/** The records that match what was typed, for a cell that ticks several. */
export function found(col: TableColumn, ed: EditState): { id: string; label: string }[] {
  const t = ed.value.trim().toLowerCase();
  return (col.picks?.all ?? []).filter((x) => x.label.toLowerCase().includes(t));
}

/** How many lines the arrows move through. */
const lines = (col: TableColumn, ed: EditState): number => (col.picks ? found(col, ed).length : matches(col, ed).length);

/** The list of a cell that ticks several: every match, the ticked ones marked. */
export function drawPicks(list: HTMLElement, col: TableColumn, ed: EditState, row: TableRow): void {
  const all = found(col, ed);
  const on = new Set(col.picks?.of(row));
  ed.pick = all.length ? Math.max(0, Math.min(ed.pick, all.length - 1)) : -1;
  list.replaceChildren(
    ...(all.length
      ? all.map((x, i) => {
          const b = el("button", `tb-opt tick${on.has(x.id) ? " ticked" : ""}${i === ed.pick ? " on" : ""}`, x.label);
          b.type = "button";
          b.tabIndex = -1;
          b.dataset["a"] = "pick";
          b.dataset["v"] = x.id;
          b.setAttribute("role", "option");
          b.setAttribute("aria-selected", String(on.has(x.id)));
          return b;
        })
      : [el("span", "tb-opt none", "Nothing matches.")]),
  );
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
export function drawChoiceEditor(col: TableColumn, ed: EditState, cell: HTMLElement, row: TableRow): HTMLInputElement {
  const i = el("input", "tb-ed");
  i.type = "text";
  i.value = ed.value;
  i.autocomplete = "off";
  i.spellcheck = false;
  if (col.picks) i.placeholder = "Find a record";
  i.setAttribute("role", "combobox");
  i.setAttribute("aria-autocomplete", "list");
  i.setAttribute("aria-expanded", "true");
  const list = el("div", "tb-opts");
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", col.title);
  if (col.picks) {
    list.setAttribute("aria-multiselectable", "true");
    drawPicks(list, col, ed, row);
  } else drawChoices(list, col, ed);
  cell.append(i, list);
  return i;
}

/** The text a pick or Return writes: the highlighted match, or nothing when none matches. */
export function pickedChoice(col: TableColumn, ed: EditState): string | null {
  const found = matches(col, ed);
  return found[ed.pick < 0 ? 0 : ed.pick] ?? null;
}

function redraw(m: Model, list: HTMLElement, col: TableColumn, ed: EditState): void {
  const row = m.shown.find((r) => r.id === ed.rowId);
  if (!col.picks) drawChoices(list, col, ed);
  else if (row) drawPicks(list, col, ed, row);
}

/** Tick or untick one record of the open cell: the one pressed, else the highlighted one. The list stays open. */
export function togglePick(m: Model, id?: string): void {
  const ed = m.edit;
  const col = ed ? m.cols.find((c) => c.key === ed.key) : undefined;
  const row = ed ? m.shown.find((r) => r.id === ed.rowId) : undefined;
  if (!ed || !col?.picks || !row) return;
  const all = found(col, ed);
  const at = id === undefined ? ed.pick : all.findIndex((x) => x.id === id);
  const hit = all[at];
  if (!hit) return;
  ed.pick = at;
  col.picks.toggle(row, hit.id, !col.picks.of(row).includes(hit.id));
}

/** Typing changed the field: narrow the list in place (the field keeps its focus). */
export function typed(m: Model, root: HTMLElement): void {
  const ed = m.edit;
  const col = ed ? m.cols.find((c) => c.key === ed.key) : undefined;
  const list = root.querySelector<HTMLElement>(".tb-opts");
  if (!ed || !col || !list) return;
  ed.typed = true;
  ed.pick = 0;
  redraw(m, list, col, ed);
}

/** The arrows move the highlight. True when the key was used. */
export function moveChoice(m: Model, root: HTMLElement, dir: 1 | -1): boolean {
  const ed = m.edit;
  const col = ed ? m.cols.find((c) => c.key === ed.key) : undefined;
  const list = root.querySelector<HTMLElement>(".tb-opts");
  if (!ed || !col || !list) return false;
  const n = lines(col, ed);
  if (!n) return true;
  ed.pick = (Math.max(0, ed.pick) + dir + n) % n;
  redraw(m, list, col, ed);
  list.querySelector(".tb-opt.on")?.scrollIntoView({ block: "nearest" });
  return true;
}
