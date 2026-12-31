// What the keys do in the room: send and stop from the field, walk the thread menu, Escape.
import { setSide, sideOpen } from "./work-side.ts";
import { step } from "./model.ts";
import type { Focus, Room } from "./room.ts";
import type { RoomState } from "./view.ts";

export interface KeyDeps {
  state: RoomState;
  rows(): string[];
  repaint(): void;
  send(text: string): void;
  stop(): void;
  /** An ask bar waits in front of the person. */
  asked(): boolean;
  /** Puts that request away, not answered. */
  away(): void;
  open(id: string): void;
  focus(f: Focus): void;
}

export function createKeys(d: KeyDeps): Room["key"] {
  const { state, rows, repaint } = d;
  /** Escape puts a waiting ask bar away; it never answers it, and never stops the work behind it. Words being written keep it where it is. */
  const kept = (key: string, mods: Parameters<Room["key"]>[2] = {}): boolean => key === "Escape" && !mods.composing && !mods.repeat && !state.menu.open && !state.chat && !state.msg?.menu && d.asked();
  const away = (typing: boolean): true => {
    if (!typing) d.away();
    return true;
  };
  return (scope, key, mods = {}) => {
    // the work view beside the chat closes first, so Escape does not stop the work behind it
    if (key === "Escape" && !mods.composing && !state.pop && !state.menu.open && !state.chat && !state.msg?.menu && scope !== "edit" && scope !== "seek" && sideOpen(state)) {
      setSide(state, false);
      repaint();
      return true;
    }
    if (scope === "field") {
      if (key === "Enter" && !mods.shift && !mods.composing) {
        // a key held a moment too long must not count as the second Enter, which cuts the running work
        if (mods.repeat) return true;
        d.send(state.draft);
        return true;
      }
      if (key === "Escape" && state.pop) {
        state.pop = null;
        repaint();
        return true;
      }
      if (kept(key, mods)) return away(state.draft.trim() !== "");
      // Esc stops the work, as the send button does; not when it is closing something else or only finishing a word
      if (key === "Escape" && !mods.composing && !state.menu.open && !state.chat && !state.msg?.menu && (state.view?.live ?? state.live)) {
        if (!mods.repeat) d.stop();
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
    if (scope !== "edit" && scope !== "seek" && kept(key, mods)) return away(false);
    // Esc stops the work from anywhere in the chat once it has closed what was in front of it
    if (key === "Escape" && !mods.composing && !state.menu.open && !state.chat && !state.msg?.menu && (state.view?.live ?? state.live)) {
      if (!mods.repeat) d.stop();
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
