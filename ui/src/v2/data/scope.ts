// What the parts of the data surface share inside one mount: the loaded tables, the Source answers, the scalars that change (V), and the functions each part publishes (f).
// A mount makes its own Scope, so two mounts never share state.
import type { SurfaceCtx } from "../surface.ts";
import type { Fns } from "./fns.ts";
import type { HeldRow, ListItem, MountRow, Row, Source, TableDef } from "./queries.ts";
import type { MenuCtx, Opts, Table } from "./types.ts";

export interface Vars {
  ctx: SurfaceCtx;
  dead: boolean;
  TODAY: string;
  LIST: ListItem[];
  MOUNTS: MountRow[];
  HELD: HeldRow[];
  keySeq: number;
  narrow: boolean;
  mid: boolean;
  LOADED_ALL: boolean;
  MENU_CTX: MenuCtx | null;
}

/** One change in a place files live: who, what, which file, where, when, which field, before, now. */
export type ChgRow = [string, string, string, string, string, string, string, string];

export interface Scope {
  el: HTMLElement;
  TABLES: Record<string, Table>;
  PLANS: Array<[string, number]>;
  LOADED: Record<string, { def: TableDef; rows: Row[] }>;
  CHG: Record<number, ChgRow[]>;
  SRC: Record<string, Source>; // the Source of a value, kept once it has been asked for
  SRCASK: Set<string>;
  offs: Array<() => void>; // what to undo on unmount
  v: Vars;
  g: Opts | null; // what this mount draws with
  wired: boolean; // the events are on
  wst: string | undefined; // the width state the last draw used
  /** Every part publishes what it declares here, and the others reach it by name. */
  f: Fns;
}

export function newScope(el: HTMLElement, ctx: SurfaceCtx): Scope {
  return {
    el,
    TABLES: {},
    PLANS: [["Starter", 9], ["Team", 29], ["Business", 59]],
    LOADED: {},
    CHG: {},
    SRC: {},
    SRCASK: new Set<string>(),
    offs: [],
    g: null,
    wired: false,
    wst: undefined,
    v: { ctx, dead: false, TODAY: "2026-12-12", LIST: [], MOUNTS: [], HELD: [], keySeq: 0, narrow: false, mid: false, LOADED_ALL: false, MENU_CTX: null },
    f: {} as Fns,
  };
}

/** What a table id with no table behind it reads as: nothing to show. */
export const NO_TABLE: Table = {
  id: "",
  name: "",
  where: "",
  src: "",
  note: "",
  rows: 0,
  users: [],
  fresh: "",
  saved: "",
  cols: [],
  sort: ["", 1],
  tot: ["count", ""],
  noun: "rows",
  hint: "",
  demo: { f: [], g: "" },
  line: () => "",
};
