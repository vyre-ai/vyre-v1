// What the parts of the data surface publish to each other (Scope.f), by name. Each part fills in its own entries when it is installed.
import type { AgentEdit, Cell, ColType, Row, TableDef } from "./queries.ts";
import type { Blk, Clause, Col, DataAct, DRow, EditLike, HistEntry, Op, Opts, Pos, Prov, Sp, Store, Table, TState, UndoRec, MenuState } from "./types.ts";

/** A column made by asking, before it gets its key. */
export type XCDef = Omit<Col, "k"> & { by: string; only: string };
/** What the resolver says about a typed value. */
export type Resolved = { ok: 1; v: Cell } | { ok: 0; msg: string };
export type ColumnAsk = { k: string } | { msg: string } | null;
export type Ref2 = { kind: string; id: string };

export interface Fns {
  exportButton(): string;
  jobLine(s: TState): string;
  pickedButtons(id: string, s: TState): string;
  columnItems(id: string, s: TState, key: string): Array<{ key: string; label: string }>;
  askLine(s: TState): string;
  columnMenu(id: string, s: TState, what: string, key: string): Promise<void>;
  columnPress(o: Opts, id: string, s: TState, a: string): void;
  readGone(o: Opts, id: string, s: TState): void;
  bringBack(o: Opts, id: string, s: TState, key: string): void;
  goneHtml(s: TState): string;
  hiddenLine(s: TState): string;
  jobPress(o: Opts, id: string, s: TState, a: string): void;
  // part A: filters, columns, table pieces
  chgLine(i: number): string;
  changesHtml(i: number): string;
  COLTY: Record<string, ColType>;
  dAgo(iso: string): number;
  priceOf(p: Cell): number;
  XC: Record<string, XCDef>;
  DNCWHY: Record<string, string>;
  xcol(k: string): Col;
  colsOf(id: string, sp: Sp): Col[];
  cval(c: Col, r: Row): Cell;
  ALIAS: Record<string, string>;
  LANES: Record<string, string[]>;
  distinct(s: TState, c: Col): string[];
  /** What a row is called: its first column. */
  nameOf(id: string, r: Row): string;
  test(c: Col, cl: Clause, r: Row): boolean;
  OPS: Record<string, Array<[string, string]>>;
  opLabel(c: Col, cl: Clause): string;
  valLabel(c: Col, cl: Clause): string;
  PRESETS: Record<string, number[]>;
  presets(c: Col): number[];
  defClause(c: Col, s: TState): Clause;
  parseFilter(id: string, s: TState, sp: Sp, text: string): Clause[] | null;
  parseColumn(id: string, text: string): ColumnAsk;
  ST: Store;
  newSp(): Sp;
  TS(id: string): TState;
  SP(s: TState): Sp;
  isTableKind(s: TState): boolean;
  cell(c: Col, r: Row): string;
  view(id: string, s: TState): DRow[];
  aggOf(id: string, s: TState, rows: DRow[], c: Col): string;
  NOUN1(c: Pick<TableDef, "one" | "noun">, n: number): string;
  word(s: TState, m: string, i: number, label: string, cls?: string): string;
  menuItems(id: string, s: TState, sp: Sp, mm: MenuState): Array<[string, string, boolean]>;
  menuHtml(s: TState): string;
  head(id: string, s: TState, o: Opts): string;
  downBanner(id: string, s: TState): string;
  where(id: string, s: TState): string;
  toolbar(id: string, s: TState): string;
  sentence(id: string, s: TState, sp: Sp): string;
  viewLine(id: string, s: TState, sp: Sp, n: number): string;
  srcLine(id: string, s: TState, sp: Sp): string;
  effLo(x: Col, narrow2: boolean, hasX: number): boolean;
  LIVE: Record<string, Opts>;
  CUSTOM: Record<string, Col>;
  parseDate(t0: string, c?: Col | null): string | null;
  EXAMPLE: Record<string, string>;
  kindOf(c: Col): string;
  choicesOf(s: TState, c: Col): string[];
  /** The records of a table by name, by id. */
  pointedAt(to: string): Promise<Map<string, string>>;
  /** What a link cell holds after a tick. */
  link(s: TState, i: number, k: string, toId: string, on: boolean): void;
  lockMsg(id: string, c: Col): string;
  UNIT(c: Col): [string, string] | null;
  curText(c: Col, r: Row): string;
  saveText(id: string, s: TState): string;
  srcLabel(id: string): string;
  who(by: string, id: string): string;
  optionsOf(s: TState, c: Col, e: EditLike): string[];
  hiOf(s: TState, c: Col, e: EditLike): number;
  resolve(id: string, s: TState, c: Col, text: Cell, e: EditLike | null): Resolved;
  frel(iso: string): string;
  firstId(): string;
  // part B: editing in place, cells and rows
  posOf(s: TState, i: number): number;
  blkMulti(s: TState): boolean;
  setBlock(s: TState, a: Pos, b: Pos): void;
  ensureHist(s: TState, i: number, k: string, old: Cell): HistEntry[];
  applyOps(o: Opts, id: string, s: TState, ops: Op[], what: string, extra?: Partial<UndoRec>): void;
  undoLast(o: Opts, id: string, s: TState): void;
  startEdit(o: Opts, id: string, s: TState, i: number, ci: number, seed: string | null): boolean;
  cancelEdit(s: TState): void;
  commitEdit(o: Opts, id: string, s: TState, opt: { silent?: boolean }): boolean;
  finishEdit(o: Opts, id: string, s: TState, mv: string): void;
  newRowObj(id: string, s: TState, name: string): Row;
  addRow(id: string, s: TState, name: string): number;
  doPaste(o: Opts, id: string, s: TState, text: string, startR?: number | null, startC?: number | null): void;
  agentEdit(id: string, d: AgentEdit): boolean;
  whenWord(at: string): string;
  hist(id: string, r: DRow, x: Col): Ref2;
  colSource(id: string, x: Col): string;
  newColHtml(id: string, s: TState): string;
  footSave(id: string, s: TState): string;
  confBar(s: TState): string;
  cardHtml(id: string, s: TState, r: DRow, big: boolean): string;
  addColumn(o: Opts, id: string, s: TState, name: string): void;
  effCols(id: string, s: TState): Col[];
  tableHtml(id: string, s: TState, rows: DRow[]): string;
  boardHtml(id: string, s: TState, rows: DRow[]): string;
  noteCards(id: string, s: TState, rows: DRow[]): string;
  cardsHtml(id: string, s: TState, rows: DRow[]): string;
  savedLine(id: string, s: TState): string;
  bulkBar(id: string, s: TState): string;
  heldPanel(s: TState): string;
  addField(id: string, s: TState): string;
  tableView(o: Opts): string;
  // part C: the three views, drawing, events
  tablesView(o: Opts): string;
  mountsView(o: Opts): string;
  render(o: Opts): void;
  visW(el: HTMLElement): number;
  revealV(el: HTMLElement, n: Element | null): void;
  fitPops(el: HTMLElement): void;
  tidOf(o: Opts): string;
  tableSpec(s: TState): Sp;
  suggestName(id: string, s: TState, sp: Sp): string;
  afterFilter(s: TState): void;
  wire(el: HTMLElement): void;
  // part D: asking, effects, the Source, start tokens
  askFind(o: Opts, id: string, s: TState): void;
  LINKT: Record<string, string>;
  addEntry(o: Opts, id: string, s: TState): void;
  saveView(o: Opts, id: string, s: TState): void;
  bulkSend(o: Opts, id: string, s: TState): Promise<void>;
  display(def: TableDef): Pick<Table, "line" | "lead" | "detail" | "newRow">;
  buildTable(def: TableDef): Table;
  loadTable(id: string): Promise<string>;
  act(o: Opts, a: DataAct): void;
  claim(o: Opts, a: DataAct, yes: () => void, no: () => void): void;
  srcKey(id: string, r: DRow, x: Col): string;
  provOf(id: string, s: TState, r: DRow, x: Col): Prov;
  askSource(o: Opts, id: string, s: TState): void;
  applyTokens(o: Opts, tk: string[]): void;
  // the grid: the shared table drawn into the table view
  slot(): string;
  mountGrid(o: Opts, refocus: boolean): void;
  hadFocus(): boolean;
  /** Someone else changed a value (an agent): tell the open grid, so a person editing that cell keeps their words and is asked. */
  gridExternal(id: string, i: number, k: string, value: Cell, by: string): void;
  dismiss(): void;
  askRemove(o: Opts, id: string, s: TState, i: number): Promise<void>;
}

export type { Blk };
