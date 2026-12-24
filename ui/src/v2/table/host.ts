// What the parts of the table (editing, selection, transfer, events) are given: the model, the DOM frame and the few actions that draw.
import type { drawFrame } from "./draw.ts";
import type { Model } from "./model.ts";

export type Frame = ReturnType<typeof drawFrame>;

export interface Host {
  m: Model;
  root: HTMLElement;
  frame(): Frame;
  dead(): boolean;
  /** Draw the rows in the window. Only when the window moved, unless forced. */
  paint(force: boolean): void;
  /** Measure, work out columns and rows again, and draw all. */
  render(): void;
  status(): void;
  focusCur(): void;
  focusEditor(select: boolean): void;
  /** Move the current cell. With `extend` the selection grows from its anchor to the new cell. */
  moveTo(r: number, c: number, extend?: boolean): void;
  closePop(): void;
  /** Tell the caller the selection changed. */
  emitSelect(): void;
}
