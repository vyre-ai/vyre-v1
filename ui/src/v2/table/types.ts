// The shared table: plain row and column descriptions in, callbacks out. It has no surface context and makes no data calls of its own, so any surface can mount it.
// Every value in a row is outside text: the table only ever sets it as text.

export type Cell = string | number | boolean | null | undefined;

/** One row: an id the caller owns, and a value for each column key. */
export interface TableRow {
  id: string;
  [key: string]: Cell;
}

export type ColumnKind = "text" | "number" | "choice";

export interface TableColumn {
  key: string;
  title: string;
  kind?: ColumnKind;
  /** A CSS grid width, for example "minmax(160px,1.6fr)" or "96px". Default "minmax(96px,1fr)". */
  width?: string;
  /** The least room this column needs, in pixels. Default 96. */
  min?: number;
  /** Which columns stay when the table is narrow: 1 stays longest, higher goes first. The first column always stays. Default 1. */
  drop?: number;
  /** Whether a person may change a value here. Needs onEdit. */
  editable?: boolean;
  /** The choices a "choice" column offers. */
  choices?: readonly string[];
  /** A cell that holds several of a list (the records it links to): editing it opens the list, each press ticks or unticks one, Escape or Tab leaves. It is never typed into. */
  picks?: {
    all: readonly { id: string; label: string }[];
    of(row: TableRow): readonly string[];
    toggle(row: TableRow, id: string, on: boolean): void;
  };
  /** How a value reads on screen. Default: the value as text, "" for empty. */
  format?(value: Cell, row: TableRow): string;
  /** A worked-out column: its value comes from the row by this function, not from `row[key]`. Such a column is not editable. */
  value?(row: TableRow): Cell;
  /** A total for the column: under each group (and under the grid when there are no groups). */
  aggregate?: "sum" | "count" | "avg" | "min" | "max";
  /** One short plain line the column's menu shows, for example "Source: outside text". */
  menuNote?: string;
}

export interface SortSpec {
  key: string;
  /** 1 ascending, -1 descending */
  dir: 1 | -1;
}

/** What the Source popover shows for one value. */
export interface SourceContent {
  title?: string;
  lines: readonly string[];
  /** A press that goes somewhere else (the history, the app it came from). */
  action?: { label: string; run(): void };
  /** More presses, after `action`. */
  actions?: readonly { label: string; run(): void }[];
  /** The line (by position in `lines`) that says the value is outside text: drawn as a warning. */
  outsideLine?: number;
}

/** Extra marks on one cell: classes (letters, digits, dash, underscore), a short word shown at the cell's end, and a hover title. */
export interface CellMark {
  className?: string;
  text?: string;
  title?: string;
  /** An agent's face shown in the cell, by the agent's id, with its name for the screen reader. */
  face?: string;
  faceName?: string;
}

/** One press in a column's menu or in the bulk bar. */
export interface MenuItem {
  key: string;
  label: string;
}

/** What a fill or a paste is about to write, as the confirm question sees it. */
export interface PendingChange {
  kind: "fill" | "paste";
  cells: number;
  target: CellBlock;
}

/** A rectangle of cells, by position in the rows and columns as drawn, with the ids and keys it covers. */
export interface CellBlock {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
  rowIds: string[];
  keys: string[];
}

/** Rows grouped by one column: a header row for each value, with its count, that can be folded. */
export interface GroupSpec {
  key: string;
  /** The order the groups come in. Values not listed follow in the order they first appear. */
  order?: readonly string[];
  /** How a header reads. Default: the value, or "Nothing set" for an empty one. */
  label?(value: string, count: number): string;
  /** Show this many rows of each group, then a "Show N more" line inside the group that adds this many again. Default: all. */
  pageSize?: number;
}

/** A block of its own under a row, of a height the caller states, drawn by the caller with text nodes. */
export interface DetailSpec {
  /** Pixels tall, or null when this row has no detail. */
  height(row: TableRow): number | null;
  render(into: HTMLElement, row: TableRow): void;
}

/** One change of one value, as the history keeps it. */
export interface EditRecord {
  rowId: string;
  key: string;
  before: string;
  after: string;
}

export interface TableOptions {
  /** Size each column to what it holds, share the room left over, and scroll sideways past that. The first column and the headings are never cut. */
  fit?: boolean;
  /** Names the table for screen readers, for example "Leads". */
  label: string;
  columns: readonly TableColumn[];
  rows: readonly TableRow[];
  /** Shown while the rows are on their way. */
  loading?: boolean;
  sort?: SortSpec | null;
  /** Plain text matched against every shown value. */
  filter?: string;
  /** false: the caller sorts and filters (a server does) and the table shows the rows as given. Default true. */
  local?: boolean;
  /** A find field above the grid. Default false: the surface has its own. */
  find?: boolean;
  /** Row height in pixels. Default 40. */
  rowHeight?: number;
  /** Words for the states. */
  emptyText?: string;
  noMatchText?: string;
  loadingText?: string;
  /** Extra marks for one cell (who changed it, a held mark). null: none. */
  cell?(row: TableRow, column: TableColumn): CellMark | null;
  /** Rows that can open a detail block under them. */
  detail?: DetailSpec;
  /** Group the rows by a column. */
  group?: GroupSpec;
  /** The group values that start folded. */
  collapsed?: readonly string[];
  /** Cell ranges by mouse and shift with the arrows. Default false. */
  selectable?: boolean;
  /** Keep a history of changes made here and answer Ctrl or Cmd Z (and Shift with it, or Y, to redo). Default false. */
  undo?: boolean;
  onSort?(sort: SortSpec | null): void;
  onFilter?(text: string): void;
  /** Return when the change is saved. A rejection's message is shown under the value, and the person keeps editing. */
  onEdit?(row: TableRow, column: TableColumn, value: string): Promise<void>;
  onOpen?(row: TableRow): void;
  /** Each row has a page of its own: an arrow on the first cell, and Shift Enter, call onOpen. */
  openArrow?: boolean;
  /** Where a value came from. null: nothing to say. The table places the popover and holds the focus. */
  source?(row: TableRow, column: TableColumn): SourceContent | null;
  /** The selection changed (null: cleared). */
  onSelect?(block: CellBlock | null): void;
  /** A fill handle on the selection (or Ctrl D, Ctrl R) asks to copy `from` into `target`. The caller writes the values and may record them for undo. */
  onFill?(target: CellBlock, from: CellBlock): void | Promise<void>;
  /** Text pasted from the clipboard as a matrix of words, and the cells it lands on (clipped to the table). */
  onPaste?(at: CellBlock, matrix: string[][]): void | Promise<void>;
  /** A group was folded or opened. */
  onGroup?(value: string, collapsed: boolean): void;
  /** A detail block was opened or closed. */
  onDetail?(row: TableRow, open: boolean): void;
  /** A fill, a paste or an undo was refused or failed. */
  onError?(error: unknown): void;
  /** What can be undone or redone changed. */
  onHistory?(state: { undo: number; redo: number }): void;
  /** A leading column of check boxes (and one in the header for all), with a bulk bar when any is checked. */
  checkable?: boolean;
  /** The buttons of the bulk bar. */
  bulk?: readonly MenuItem[];
  onCheck?(ids: readonly string[]): void;
  onBulk?(action: string, rows: readonly TableRow[]): void;
  /** A small menu on each column header: sort both ways, hide, and these. */
  headerMenu?: boolean;
  /** Room kept at the end of the last heading for a control the caller puts there, in pixels. */
  headEnd?: number;
  menuItems?(column: TableColumn): readonly MenuItem[];
  /** A press on one of `menuItems`. */
  onMenu?(item: string, column: TableColumn): void;
  /** Columns left out, by key, and told when a person hides one. */
  hidden?: readonly string[];
  onHide?(key: string): void;
  /** A line under the grid for a new row: the text goes to onAdd. */
  add?: { placeholder?: string };
  onAdd?(text: string): void | Promise<void>;
  /** Ask in plain words ("Set 14 cells?") before a fill or a paste writes. */
  confirm?: boolean;
  /** After the person says yes, and before the write: false stops it. */
  onConfirm?(change: PendingChange): boolean | Promise<boolean>;
  /** A press held on a cell for 550 ms (measured in animation frames). */
  onHold?(row: TableRow, column: TableColumn): void;
  /** Show this many rows, then a "Show more" line that adds this many again. */
  pageSize?: number;
  /** "auto": the table is as tall as its rows and the page scrolls, not the table. Default: it fills its box and scrolls inside. */
  height?: "auto";
  /** false: no bulk bar of its own when rows are checked (the caller draws one). Default true. */
  bulkBar?: boolean;
  /** A press on the cell that is already current starts editing it (as well as Return and a double press). */
  pressToEdit?: boolean;
  /** The Source popover was closed. */
  onSourceClose?(): void;
  /** Editing a choice cell: typing narrows the list of choices, the arrows and Return pick, Escape leaves. Default: a plain list to choose from. */
  typeAhead?: boolean;
  /** One quiet line under the current cell (why it cannot change, where its words came from). null: none. Set as text. */
  note?(row: TableRow, column: TableColumn): string | null;
}

export interface TableHandle {
  update(next: Partial<TableOptions>): void;
  setRows(rows: readonly TableRow[]): void;
  focusCell(rowId: string, key: string): boolean;
  /** Open the Source popover on a cell, with this content or what `source` says. False when the cell is not there. */
  openSource(rowId: string, key: string, content?: SourceContent): boolean;
  /** Open a column's header menu. */
  openMenu(key: string): boolean;
  /** Start editing a cell, with `seed` as the text (null: the value as it is). False when the cell cannot be edited. */
  startEdit(rowId: string, key: string, seed: string | null): boolean;
  /** Put the focus on the current cell. */
  focus(): void;
  /** Close the popover and the header menu, if open. */
  dismiss(): void;
  /** Save the open edit, as Return does. */
  commit(): Promise<void>;
  /** How many rows (and headers and details) are in the DOM now (a test and the harness read it). */
  rendered(): number;
  /** The selected cells, or null. */
  selection(): CellBlock | null;
  select(block: { r0: number; c0: number; r1: number; c1: number } | null): void;
  toggleGroup(value: string, collapsed?: boolean): void;
  toggleDetail(rowId: string, open?: boolean): void;
  /** The ids of the checked rows. */
  checked(): string[];
  check(ids: readonly string[]): void;
  /** Add one more page of rows (what the Show more line does). */
  showMore(): void;
  /**
   * Someone else changed a value (an agent, another person). The row is patched. If a person is editing that very cell, their text is kept and a quiet line says
   * "<by> changed this to <shown>" with Keep mine and Take theirs: a person's edit always wins unless they take the other.
   * `shown` is how the value reads (default: the value as text).
   */
  external(rowId: string, key: string, value: Cell, by: string, shown?: string): void;
  /** Keep changes the caller made (a fill, a paste) in the history so they can be undone. */
  record(edits: readonly EditRecord[]): void;
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
  unmount(): void;
}
