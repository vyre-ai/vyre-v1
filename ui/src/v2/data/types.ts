// The inner shapes of the data surface: a column, a row as the editor sees it, one table's state, the open panels, and the options one mount draws with.
import type { SurfaceAction, SurfaceTarget } from "../surface.ts";
import type { Cell, ColDef, Filter, Row, Source, TableDef } from "./queries.ts";

export type Col = ColDef;
/** A row with its place in the table's own list. Every value in it is outside text. */
export interface DRow {
  _i: number;
  [k: string]: Cell;
}
export type Clause = Filter;
/** What a table view asks for: a filter, a grouping, and the columns made by asking. */
export interface Sp {
  f: Clause[];
  g: string;
  x: string[];
}
/** A table as drawn: its definition and the words that go with its rows. */
export interface Table extends TableDef {
  line(r: DRow): string;
  lead?(s: TState): string;
  detail?(r: DRow): string;
  newRow?(name: string): Row;
}

export interface HistEntry {
  v: Cell;
  by: string;
  at: string;
}
export interface Edit {
  i: number;
  k: string;
  c: number;
  val: string;
  orig: string;
  typed: boolean;
  dd: number | null;
  err: string;
  t0: number;
  fill?: boolean;
  card?: boolean;
}
/** The edit as the resolver reads it (a pasted value has no cell behind it). */
export interface EditLike {
  typed: boolean;
  val: string;
  dd: number | null;
  orig: string;
}
export interface Blk {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}
export interface Pos {
  r: number;
  c: number;
}
export interface Cur {
  i: number;
  c: number;
}
export interface Op {
  i: number;
  k: string;
  old: Cell;
  v: Cell;
}
export interface Fill {
  ops: Op[];
  text: string;
  done: string;
  skipped: number;
}
export interface UndoRec {
  ops?: Array<{ i: number; k: string; old: Cell }>;
  added?: number[];
  col?: string;
}
export interface FSave {
  text: string;
  undo: UndoRec | null;
}
export interface Clash {
  i: number;
  k: string;
  by: string;
  t: string;
  name: Cell;
}
export interface Pend {
  i: number;
  k: string;
  v: Cell;
  by: string;
}
export interface Ref {
  i: number;
  k: string;
}
export interface MenuState {
  m: string;
  i: number;
}
export interface SavedView {
  key: string;
  name: string;
}
export interface AgentMark {
  by: string;
  at: string;
  n: number;
}
export interface Drag {
  r: number;
  c: number;
  moved: boolean;
}

/** One table's state in one mount. */
export interface TState {
  /** The selection bar is asking "Delete these?". */
  askDel?: boolean;
  /** What an export or a delete came to: the line under the toolbar, with "Open" the file or "Undo". */
  note?: { text: string; file?: string; back?: DRow[]; column?: { col: Col; at: number } } | null;
  /** The question under way about one column: its new name, or whether to remove it. */
  /** columns this person hid from this table, until the page is loaded again */
  hidden?: { k: string; t: string }[];
  colAsk?: { what: "label"; k: string; t: string; to: string } | { what: "choices"; k: string; t: string; titles: string[]; added: string; why: string; word: "stage" | "choice" } | { what: "name"; k: string; t: string; value: string } | { what: "gone"; k: string; t: string; rows: number; token: string; confirm: string[] } | { what: "kind"; k: string; t: string; to: string; lost: number; token: string; confirm: string[] } | null;
  focusColName?: boolean;
  /** What changed on this table lately, shown with the add-column box. */
  changes?: Array<{ text: string; at: number }>;
  rows: DRow[];
  sort: [string, number];
  view: string;
  sp: Record<string, Sp>;
  views: SavedView[];
  find: string;
  shown: number;
  edit: Edit | null;
  saved: string;
  undo: { view: string; k: string } | null;
  where: boolean;
  moved: boolean;
  tried: string;
  menu: MenuState | null;
  sel: Set<number>;
  bdraft: string;
  fx: string;
  saving: string | null;
  gshow: Record<string, number>;
  gcol: Record<string, boolean>;
  tot: [string, string];
  open: number | null;
  held: boolean;
  heldOpen: number;
  addd: string;
  cur: Cur | null;
  blk: Blk | null;
  anchor: Pos | null;
  hist: Record<string, HistEntry[]>;
  ag: Record<string, AgentMark>;
  fsave: FSave | null;
  clash: Clash | null;
  fresh: Set<number>;
  nrv: string;
  newcol: string | null;
  /** Removed columns of this table, read when the add-column box opens. */
  gone?: { id: string; k: string; t: string; rows: number }[];
  /** the kind of the column being added */
  newtype?: string;
  newchoices?: string;
  newcur?: string;
  /** A new link column: the table it points to, and the tables there are to point to. */
  newto?: string;
  newtables?: Array<{ id: string; name: string }>;
  histOpen: Ref | null;
  fill: Fill | null;
  pend: Pend | null;
  order: number[];
  tick: number;
  cols: Col[] | null;
  prov: Ref | null;
  hm: string | null;
  // set by the pointer and the start tokens
  tk?: string;
  _d?: Drag | null;
  _held?: boolean;
  _dragged?: boolean;
  _sv?: string;
  _gi?: boolean;
  dragI?: number | null;
  focusEd?: boolean;
  focusCell?: boolean;
  focusNr?: boolean;
  focusNc?: boolean;
  focusConf?: boolean;
}

/** What the Source popover reads for one value. */
export interface Prov {
  lines: string[];
  outside?: boolean | undefined;
  main?: { label: string; src: { kind: string; id: string } } | undefined;
  hist: { kind: string; id: string };
}

/** The options one mount draws with (what the shell gave, and the tokens read from it). */
export interface Opts {
  el: HTMLElement;
  view: string;
  id: string;
  theme: "light" | "dark";
  start: string[];
  stillTok: boolean;
  tok: string[];
  onAction(a: SurfaceAction): void;
  onOpen(t: SurfaceTarget): void;
}

/** What a state-changing press tells the shell and the store. */
export interface CellEdit {
  row: number;
  key: string;
  value: Cell;
  rowId?: Cell;
}
export type DataAct = SurfaceAction & { id?: string; cells?: CellEdit[]; row?: number; key?: string; value?: Cell; toId?: string; unlink?: boolean };

export interface Mounts {
  /** the change that could not be brought back */
  failed?: string;
  chg: number;
  more: Record<string, number>;
  see: Record<string, boolean>;
  back: Record<string, boolean>;
}
export interface Store {
  mounts: Mounts;
  t: Record<string, TState>;
}

export interface MenuCtx {
  id: string;
  sp: Sp;
}
export interface PasteBlock {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}
export type SourceMain = NonNullable<Source["main"]>;
