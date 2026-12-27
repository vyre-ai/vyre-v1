// What the moved parts of the Automations surface may reach: the element, the context, the state and the few helpers they share.
import type { SurfaceCtx } from '../surface.ts';
import type { Loop } from './types.ts';
import type { State } from './views.ts';

export interface Host {
  el: HTMLElement;
  ctx(): SurfaceCtx;
  tokens(): string[];
  S: State;
  emit(a: { type: string; [k: string]: unknown }): void;
  open(x: { kind: string; id?: string }): void;
  act(a: string, input?: unknown): Promise<unknown>;
  R(): void;
  lost(what: string): void;
}
export interface Actions {
  runTest(id: string): Promise<void>;
  /** Stop following a test run: one, or all of them when the page goes. */
  stopTest(id: string): void;
  stopTests(): void;
  saveSteps(l: Loop): void;
  doPause(id: string, to: boolean): void;
  doRun(id: string): Promise<void>;
  doRetry(id: string): Promise<void>;
}
