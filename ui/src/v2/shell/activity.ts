// The chat's Activity panel as a tab of the right side. The room draws it; the shell gives it the place and says whether it is in front.
import type { SideHost } from "../surface.ts";
import { activityPane, fill, isSolo, openPane, shelvePane, toggleSide, type Pane } from "./stage.ts";
import type { App, Live } from "./app.ts";
import { nameWindow } from "./stage-dom.ts";
import { windowLines } from "./window-lines.ts";

/** A window narrow enough to show one side at a time (the width is the one shell.css turns at). */
export const oneSide = (): boolean => window.matchMedia("(max-width:884px)").matches;

/** The place a chat's panel is drawn in: one for each chat, moved into the tab when it is shown. */
export function sideEl(app: App, l: Live): HTMLElement {
  if (!l.side) {
    l.side = l.article.ownerDocument.createElement("div");
    l.side.className = "v2 v2-room x7-acthost";
  }
  l.side.dataset["theme"] = app.S.theme;
  return l.side;
}

/** Tells every chat on screen or waiting where its panel stands, when that changed. */
export function hostSides(app: App): void {
  const st = app.S.stage;
  for (const [key, l] of app.live) {
    if (!l.pane.conv || !l.surface) continue;
    const mine = st.panes[0]?.key === key;
    const shown = mine && st.panes[1]?.of === key;
    const tabs = mine ? st.tabs.length : (st.kept[key]?.tabs.length ?? 0);
    /* out of sight: the side is put away, or a small window has the chat in front */
    const fresh = mine && (st.panes.length < 2 || (oneSide() && st.focus === 0)) && st.tabs.some((p) => p.fresh);
    const own = windowLines(st, l.pane);
    const said = `${shown}|${tabs}|${fresh}|${app.S.theme}|${own.fill}|${own.forum}`;
    if (l.sideSaid === said) continue;
    l.sideSaid = said;
    const room = l.pane;
    l.surface.update({ side: { ...host(app, room, sideEl(app, l), shown, tabs, fresh), window: own } });
  }
}

function host(app: App, room: Pane, el: HTMLElement, shown: boolean, tabs: number, fresh: boolean): SideHost {
  const st = app.S.stage;
  const here = (): boolean => st.panes[0]?.key === room.key;
  const open = (): void => {
    openPane(st, activityPane(room));
  };
  return {
    el,
    shown,
    tabs,
    fresh,
    ask(want) {
      if (!here()) return;
      if (want) open();
      else if (st.panes[1]?.of === room.key) shelvePane(st, 1);
      else return;
      app.renderStage();
    },
    name(title) {
      // after this draw: renaming draws the stage, which draws the room again
      queueMicrotask(() => nameWindow(app, activityPane(room).key, title || activityPane(room).title));
    },
    toggle() {
      if (!here()) return;
      const unseen = oneSide() && st.focus === 0 ? st.panes[1] : undefined;
      if (isSolo(st)) fill(st, 0);
      /* a small window: what waits behind the chat is brought in front, not put away */
      else if (unseen) {
        st.focus = 1;
        unseen.fresh = false;
      }
      else if (st.panes.length > 1 || st.tabs.length) toggleSide(st);
      else open();
      app.renderStage();
    },
  };
}
