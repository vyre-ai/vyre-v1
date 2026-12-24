# The shared table

One grid for every surface (Leads and Pipeline, the data surface, the phone). It takes plain row and column descriptions and callbacks. It has no surface context, makes no data call and reads no clock.

```ts
import { mountTable } from "../table/index.ts";
import "../table/table.css";
const t = mountTable(el, { label: "Leads", columns, rows, onSort, onFilter, onEdit, onOpen, source });
t.update({ rows, loading: false });
t.unmount();
```

## Exports (`ui/src/v2/table/index.ts`)

| Export | What |
|---|---|
| `mountTable(el, options): TableHandle` | Draws the grid inside `el` (in a `.v2-table` box). |
| `TableHandle` | `update(partial options)`, `setRows(rows)`, `focusCell(rowId, key): boolean`, `rendered(): number` (rows in the DOM), `unmount()` |
| `TableOptions` | `label`, `columns`, `rows`, `loading`, `sort`, `filter`, `local`, `find`, `rowHeight`, `emptyText`, `noMatchText`, `loadingText`, and the callbacks below |
| `TableColumn` | `key`, `title`, `kind` (text, number, choice), `width` (CSS grid width), `min` (pixels), `drop` (1 stays longest; the first column always stays), `editable`, `choices`, `format(value,row)` |
| `TableRow` | `{ id: string; [columnKey]: Cell }` |
| Callbacks | `onSort(sort)`, `onFilter(text)`, `onEdit(row, column, value): Promise<void>` (a rejection's message shows under the value and editing continues), `onOpen(row)`, `source(row, column): { title?, lines, action? } or null` |
| Pure helpers | `columnsFor`, `compareCells`, `sortRows`, `filterRows`, `windowRange`, `parseValue` |
| `mount(el, ctx)` | A small demo surface on sample rows (start tokens `rows=5000`, `loading`, `empty`, `find`) that the harness and the tests drive. |

## Behaviour

- **Columns from width.** The first column always shows; the others show in order of `drop` while their `min` widths fit. Drawn again when the width changes.
- **Windowed.** Only the rows in view plus a buffer are in the DOM (5,000 rows draw under 200).
- **Sort and find** are local unless `local: false` (then the caller sorts and filters). A header press cycles up, down, off.
- **Keyboard.** Arrows, Page Up and Down, Home and End (with Ctrl: first and last row); Enter edits an editable cell, or opens the row; typing starts an edit; in the editor Enter saves, Escape leaves, Tab saves and moves; `S` opens the Source popover for the cell and Escape closes it and returns the focus. Every pressable thing has a visible focus ring.
- **Text only.** Every value is set with `textContent`.
- **States** in plain words: loading, nothing yet, nothing matches.

Tokens only (`ui/src/v2/tokens.css`); everything is under `.v2-table`.

## Options for a fuller grid (all off by default)

| Option | What it does | Callbacks and handle |
|---|---|---|
| `cell(row, column)` | Extra marks on a cell: `{ className, text, title }` (who changed it, a held mark). The class takes letters, digits, dash and underscore only; the text is set as text. | none |
| `detail: { height(row), render(into, row) }` | A row can open a block under it, of the height the caller states (null: this row has none). A small arrow opens it; Alt with the Down and Up arrows does too. Windowing stays right with blocks of any height. | `onDetail(row, open)`, `toggleDetail(rowId, open?)` |
| `group: { key, order?, label? }`, `collapsed` | Rows grouped by a column, a header row with its count for each value, folded by a press. The footer count still counts folded rows. | `onGroup(value, collapsed)`, `toggleGroup(value, collapsed?)` |
| `selectable` | Blocks of cells: press and drag, Shift with a press or the arrows, Ctrl or Cmd A, Escape clears. | `onSelect(block or null)`, `selection()`, `select(block)` |
| `onFill(target, from)` | A fill handle on the selection's corner, dragged over the cells beside it; Ctrl D fills down, Ctrl R right. The table writes nothing: the caller does. | `record(edits)` keeps the writes for undo |
| `onPaste(at, matrix)` | Text pasted from the clipboard as a matrix, landing from the selection's top left or the current cell, clipped to the table. Copy sends the selected cells out as tab and line separated text. | |
| `undo` | A history of changes made in the cell and of what `record` was given; Ctrl or Cmd Z undoes, with Shift or Y redoes, all through `onEdit` (a fill or paste is one step). | `onHistory({ undo, redo })`, `undo()`, `redo()` |
| `onError(error)` | A fill, paste or undo that failed or was refused. | |

Also exported: `buildLayout`, `windowItems` (where groups, rows and details stand, and which are in the window), `fillTarget` (the cells a fill drag would write), `parseMatrix`, and the history functions (`newHistory`, `record`, `peekUndo`, `peekRedo`, `commitUndo`, `commitRedo`).

Start tokens of the demo surface: `group`, `detail`, `marks`, `select`, `fill`, `paste`, `undo`.

## Data options (added for the data grid)

| Option | What it does |
|---|---|
| `checkable`, `bulk`, `onCheck`, `onBulk` | A check box on each row and in the header; a bulk bar ("2 selected") with the `bulk` buttons and Clear. Handle: `checked()`, `check(ids)`. |
| `headerMenu`, `menuItems`, `onMenu`, `hidden`, `onHide` | A menu on each header: sort first to last, last to first, hide, your own items, and the column's `menuNote`. |
| `TableColumn.value(row)` | A worked-out column: shown, sorted, found and totalled from this function. Not editable. |
| `TableColumn.aggregate` | `sum`, `count`, `avg`, `min`, `max`: a line under each group, or under the grid when rows are not grouped. `aggregateOf` is the pure helper. |
| `add`, `onAdd(text)` | A line under the grid for a new row. Return sends the text and empties the line. |
| `confirm`, `onConfirm(change)` | A fill or a paste first asks "Set 14 cells?" (Set them, Leave them, Escape). After a yes, `onConfirm` may return false to stop it. |
| `onHold(row, column)` | A press held 550 ms (counted in animation frames) on a cell. The press that ends it is not a click. |
| `cell()` returning `{ face, faceName }` | An agent's face in the cell, drawn by `ui/src/v2/faces`. |
| `pageSize` | Show this many rows, then a "Show N more" line. Handle: `showMore()`. Resets when the find text changes. |

## Used by data

The data surface draws its table with `mountTable` (see `ui/src/v2/data/grid.ts`): `height: "auto"`, `pressToEdit`, `bulkBar: false`, `local: false` (the surface sorts and filters), `checkable`, `headerMenu`, `selectable`, `onFill` and `onPaste` (the surface asks first), `onHold` (history), `source` and `onSourceClose`, `group`, `detail` and `add`. Handle: `openSource(rowId, key, content?)`, `openMenu(key)`, `startEdit(rowId, key, seed)`, `commit()`, `focus()`, `dismiss()`, `check(ids)` (does not call `onCheck`).

## Restored for the data grid

| Option | What it does |
|---|---|
| `typeAhead` | A choice cell opens a field and a list: typing narrows the choices (those that start with it first, then those that contain it), Up and Down move, Return or Tab pick the highlighted one (Return with no match keeps the list open), Escape leaves, a press picks. Without it a choice cell is a plain list. |
| `note(row, column)` | One quiet line under the current cell, set as text (role note). |
| `external(rowId, key, value, by, shown?)` (handle) | Someone else changed a value. The row is patched. If a person has that cell open, their text stays and a line says "<by> changed this to <shown>" with Keep mine and Take theirs; a person's edit always wins unless they take the other. Rows given to `update` that move the open cell under the person do the same, as "Someone". |
| `group.pageSize` | Each group shows this many rows and a "Show N more" line inside the group; the header count still counts every row. |
| History by keyboard | With `onHold`: the menu key, Shift F10 or Alt H on the current cell, and the right button, do what a held press does. |
