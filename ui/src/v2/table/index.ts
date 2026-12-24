// The shared table module. Any surface mounts `mountTable`; `mount` is a small demo surface the harness and the tests drive.
export { mountTable } from "./table.ts";
export { mount } from "./demo.ts";
export { columnsFor, compareCells, filterRows, parseValue, sortRows, windowRange } from "./columns.ts";
export { buildLayout, windowItems } from "./layout.ts";
export { fillTarget, parseMatrix } from "./transfer.ts";
export { commitRedo, commitUndo, newHistory, peekRedo, peekUndo, record } from "./history.ts";
export type {
  Cell,
  CellBlock,
  CellMark,
  ColumnKind,
  DetailSpec,
  EditRecord,
  GroupSpec,
  SortSpec,
  SourceContent,
  TableColumn,
  TableHandle,
  TableOptions,
  TableRow,
} from "./types.ts";
