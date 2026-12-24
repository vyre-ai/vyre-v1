// What the keys do in the room: send from the field, walk the thread menu, Escape.
import { step } from "./model.ts";
import type { Focus, Room } from "./room.ts";
import type { RoomState } from "./view.ts";

export interface KeyDeps {
  state: RoomState;
  rows(): string[];
  repaint(): void;
  send(text: string): void;
  open(id: string): void;
  focus(f: Focus): void;
}

export function createKeys(d: KeyDeps): Room["key"] {
  const { state, rows, repaint } = d;
  return (scope, key, mods = {}) => {
    if (scope === "field") {
      if (key === "Enter" && !mods.shift && !mods.composing) {
        d.send(state.draft);
        return true;
      }
      if (key === "Escape" && state.pop) {
        state.pop = null;
        repaint();
        return true;
      }
      return false;
    }
    if (key === "Escape" && state.pop && !state.menu.open) {
      state.pop = null;
      d.focus("field");
      repaint();
      return true;
    }
    if (!state.menu.open) return false;
    if (key === "Escape") {
      state.menu.open = false;
      d.focus("thread");
      repaint();
      return true;
    }
    if (scope === "filter") {
      const r = rows();
      const i = state.menu.sel ? r.indexOf(state.menu.sel) : -1;
      if (key === "ArrowDown" || key === "ArrowUp") {
        state.menu.sel = r[step(i < 0 ? (key === "ArrowDown" ? -1 : 0) : i, key === "ArrowDown" ? 1 : -1, r.length)] ?? null;
        repaint();
        return true;
      }
      if (key === "Enter") {
        if (state.menu.sel) d.open(state.menu.sel);
        return true;
      }
    }
    return false;
  };
}
