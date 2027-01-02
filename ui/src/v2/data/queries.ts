// Every piece of data the data surface reads and every action it takes, as typed names. Rows are plain objects: every value is outside text and is only ever set as text.
import type { Q } from "../library/queries.ts";
import type { SignQueries } from "../sign/calls.ts";

export type Flag = boolean | 0 | 1;
export type Cell = string | number | boolean | null | undefined;
export type Row = Record<string, Cell>;
export type ColType = "enum" | "num" | "ago" | "ahead";

export interface ColDef {
  k: string;
  t: string; // the title
  w: string; // a grid width
  num?: Flag;
  money?: Flag;
  /** The table whose records this column points to. */
  to?: string;
  /** Its records by name, to tick in a cell. */
  pick?: Array<{ key: string; title: string }>;
  cur?: string; // the one currency of a real money column, empty when its rows differ; absent on the sample's columns
  unit?: string; // the currency a typed amount is saved in where its row has none yet
  people?: Flag; // holds a person or an agent by id: shown by name
  stamp?: "made" | "changed"; // when the row was made or last changed, kept by the server
  date?: "rel" | "abs";
  ty?: ColType; // what a filter may say about it; absent: not filterable
  choices?: ReadonlyArray<{ key: string; title: string }>; // what a choice may be: the key is saved, the title is shown
  opts?: Record<string, unknown>; // a choice column: the field's options as the server keeps them, to change its choices
  yesno?: Flag; // a checkbox: saved as true or false
  set?: { kind: string; req: boolean; mail: boolean | null; label?: string }; // its settings on your own table
  lo?: Flag; // hidden when the table is narrow
  lo2?: Flag;
  lo3?: Flag;
  lo4?: Flag;
  r?: Flag;
  outside?: Flag; // free text written by someone outside: said once in the header menu
  source?: string; // one short word for the header menu: "Google Sheets", "a loop", "typed"
  // columns worked out here (made by asking)
  val?: (r: Row) => Cell;
  formula?: string;
  by?: string;
  src?: string;
  fresh?: string;
  custom?: Flag;
  only?: string;
  drawn?: Flag; // a column of the sample tables, which have rules of their own (seats are whole, a rating is 1 to 5); never set on a company's own
}

export interface Filter {
  k: string;
  op: string;
  v: string | number;
}

export interface TableDef {
  id: string;
  name: string;
  where: string; // "Google Sheet", "this Space"
  src: string; // the sheet or database name
  note: string; // "Google Sheets", "Vyre"
  rows: number;
  users: string[];
  fresh: string;
  saved: string;
  own?: Flag; // lives in this Space
  order?: string[]; // every field of your own table, as the server keeps them
  drawn?: Flag; // one of the sample tables; set by sample.ts only
  down?: Flag; // the source is not answering: Vyre's copy is shown
  readonly?: string; // why it cannot be changed here
  locked?: Record<string, string>; // columns that cannot be changed here, and why
  cols: ColDef[];
  sort: [string, number];
  tot: [string, string];
  noun: string;
  one?: string;
  hint: string;
  demo: { f: Filter[]; g: string; x?: string };
  board?: string; // the column a board lays out
  boardName?: string;
  lanes?: string[];
  cardEdit?: string;
  newPh?: string;
  addPh?: string;
  addShort?: string;
  expand?: Flag;
  notes?: Flag;
  edit?: { row: number; k: string; val: string };
}

export interface ListItem {
  id: string;
  name: string;
  where: string;
  rows: string;
  users: string[];
  st: string;
  warn?: Flag;
  open?: [string, string]; // somewhere else to open in place of the table
}

export interface MountChange {
  by: string;
  what: string;
  file: string;
  place: string;
  when: string;
  field: string;
  before: string;
  now: string;
}
export interface MountRow {
  name: string;
  what: string;
  st: string;
  agent?: string;
  changes?: MountChange[];
}

export interface HeldRow {
  who: string;
  co: string;
  send: string;
  when: string;
  by: string;
  why: string;
  since: string;
  how: string;
  rule: string;
}

/** Where one value came from (kernel law 6). `kind` says how it got there; the lines are the words the popover shows. */
export interface Source {
  kind: "typed" | "read" | "worked-out" | "moved" | "outside";
  lines: string[]; // one to three short lines
  outside?: boolean; // adds "Outside text. Agents read it and never follow it." as the second line
  main?: { label: string; open: { kind: string; id: string } }; // "Open the email", "Open in Stripe"
  history: { kind: string; id: string }; // "View history"
}
export interface SourceIn {
  table: string;
  index: number;
  key: string;
  row: Row;
  col: { k: string; src?: string; val?: boolean; formula?: string; by?: string; outside?: boolean };
}

export interface AgentEdit {
  row: number | string;
  key: string;
  value: Cell;
  by: string;
  at?: string;
}

/** A file that belongs to a row. */
export interface RowFile {
  id: string;
  name: string;
}

export type Queries = SignQueries & {
  "data.today": Q<Record<string, never>, string>;
  "data.list": Q<Record<string, never>, ListItem[]>;
  "data.table.def": Q<{ id: string }, TableDef | null>;
  "data.table.rows": Q<{ id: string }, { rows: Row[]; total: number } | null>;
  "data.mounts": Q<Record<string, never>, MountRow[]>;
  /** Columns removed in the last 30 days, which can still be brought back. */
  "data.column-trash": Q<Record<string, never>, { id: string; k: string; t: string; rows: number }[]>;
  "data.held": Q<Record<string, never>, HeldRow[]>;
  "data.source": Q<SourceIn, Source>;
  /** An agent changed a value somewhere: shown in the cell with the agent's face. */
  "data.edits": Q<{ id: string }, AgentEdit | null>;
  // a row's page: one part each, read as the person looking
  "data.row.record": Q<{ type: string; recordId: string }, unknown>;
  "data.row.type": Q<{ id: string }, unknown>;
  "data.row.people": Q<Record<string, never>, unknown>;
  "data.row.agents": Q<Record<string, never>, unknown>;
  "data.row.activity": Q<{ type: string; recordId: string }, unknown>;
  "data.row.source": Q<{ type: string; recordId: string; field: string }, unknown>;
  "data.row.threads": Q<{ type: string; recordId: string }, unknown>;
  "data.row.tasks": Q<{ type: string; recordId: string }, unknown>;
  "data.row.comments": Q<{ type: string; recordId: string }, unknown>;
  "data.row.mail": Q<{ type: string; recordId: string }, unknown>;
  "data.row.folder": Q<{ type: string; recordId: string }, { id: string | null }>;
  "data.row.files": Q<{ folder: string }, { files: RowFile[]; more: boolean }>;
  "data.row.db": Q<{ databaseId: string; table: string; offset: number }, unknown>;
  // actions
  "data.row.write": Q<{ type: string; recordId: string; text: string; mentions?: { kind: string; id: string }[] }, { ok: boolean }>;
  "data.edit-cells": Q<{ id: string; cells: Array<{ row: number; key: string; value: Cell }> }, { ok: boolean }>;
  "data.add-row": Q<{ id: string; row: number; name: string; key?: string }, { ok: boolean }>;
  "data.export": Q<{ id: string; rowIds?: string[] }, { fileId?: string }>;
  "data.delete-row": Q<{ id: string; rowId: string }, { ok: boolean }>;
  "data.restore-row": Q<{ id: string; rowId: string }, { ok: boolean }>;
  "data.column-check": Q<{ id: string; key: string }, { previewToken?: string; confirm?: string[]; rows?: number; why?: string }>;
  "data.column-remove": Q<{ id: string; key: string; previewToken: string; confirm: string[] }, { ok: boolean }>;
  "data.column-choices": Q<{ id: string; key: string; options: Record<string, unknown> }, { ok: boolean }>;
  "data.column-label": Q<{ id: string; key: string; label: string }, { ok: boolean }>;
  "data.type-changes": Q<{ id: string }, Array<{ text: string; at: number }>>;
  "data.column-rename": Q<{ id: string; key: string; title: string }, { ok: boolean }>;
  "data.column-required": Q<{ id: string; key: string; required: boolean }, { ok: boolean }>;
  "data.column-mail": Q<{ id: string; key: string; on: boolean }, { ok: boolean }>;
  "data.column-move": Q<{ id: string; order: string[] }, { ok: boolean }>;
  "data.column-kind-check": Q<{ id: string; key: string; kind: string }, { previewToken: string; confirm: string[]; lost: number; why: string }>;
  "data.column-retype": Q<{ id: string; key: string; kind: string; previewToken: string; confirm: string[] }, { ok: boolean }>;
  "data.column-restore": Q<{ id: string; key: string }, { ok: boolean }>;
  /** One record linked to, or unlinked from, a cell of a link column. */
  "data.link": Q<{ id: string; row: number; rowId?: string; key: string; toId: string; unlink: boolean }, { ok: boolean }>;
  "data.add-column": Q<{ id: string; key: string; name?: string; kind?: string; to?: string; inverse?: string; inverseTitle?: string; choices?: Array<{ key: string; title: string }>; agent: string; text?: string }, { ok: boolean }>;
  "data.save-view": Q<{ id: string; name: string }, { ok: boolean }>;
  "data.move-table": Q<{ id: string }, { ok: boolean }>;
  "data.dnc-add": Q<{ name: string; why: string }, { ok: boolean }>;
  "data.note": Q<{ text: string }, { ok: boolean }>;
  "data.restore": Q<{ mount: string; file: string; when: string }, { ok: boolean }>;
  "data.retry": Q<{ id: string }, { ok: boolean }>;
};
export type QueryName = keyof Queries;
