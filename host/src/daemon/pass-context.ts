// Marks the work of a consumer pass (the hook runner's and the projections runner's), so code that runs inside one can tell: a purge that waits for "the consumers to be caught up" must not wait for the very
// pass it is running in (it would wait for itself until its bound ran out: a seal that runs from a consumer took two minutes).
import { AsyncLocalStorage } from "node:async_hooks";

const inPass = new AsyncLocalStorage<true>();
/** Runs `f` (and everything it awaits) as a consumer pass. */
export const asPass = <T>(f: () => T): T => inPass.run(true, f);
/** Is the caller part of a consumer pass? */
export const insidePass = (): boolean => inPass.getStore() === true;
