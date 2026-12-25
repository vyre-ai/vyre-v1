// A chat that was renamed elsewhere, or named automatically, while it is open: the list says so first, and the open chat takes the name without a reload.
import type { SurfaceCtx } from "../surface.ts";
import type { RoomState } from "./view.ts";

/** Call with each new list. It acts only when the list name of the open chat differs from what it said before. */
export function followName(ctx: SurfaceCtx, state: RoomState, id: string): () => void {
  let said = state.threads.find((t) => t.id === id)?.name;
  return () => {
    const name = state.threads.find((t) => t.id === id)?.name;
    if (!name || name === said) return;
    said = name;
    if (state.view?.thread.id !== id || state.view.thread.name === name) return;
    state.view = { ...state.view, thread: { ...state.view.thread, name } };
    ctx.onAction({ type: "thread", id, title: name });
  };
}
