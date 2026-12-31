// Back and forward on the live stage: noting what comes onto the screen, and going to an entry (rules in nav.ts, kernel L53).
import type { App } from "./app.ts";
import { note, step } from "./nav.ts";
import type { Entry, Vis } from "./nav.ts";
import { placeOf, targetOf } from "./place.ts";
import { findProject, known, unlisted } from "./find-project.ts";
import { staying } from "./box.ts";
import { allPanes, focusPane, paneFor, swapIn, toggleWall } from "./stage.ts";
import type { Pane } from "./stage.ts";

const WALL: Entry = { wall: true, title: "All projects" };
const entryOf = (p: Pane): Entry => ({ wall: false, key: p.key, target: p.target, title: p.title });

export function installHistory(app: App): void {
  const { S, nav, navState } = app;
  const focused = (): Pane | undefined => (S.stage.focus != null ? S.stage.panes[S.stage.focus] : undefined);
  const visNow = (): Vis => {
    const f = focused();
    const whole = S.stage.panes.length === 0 || S.stage.wallOver;
    return { wall: whole, keys: S.stage.panes.map((p) => p.key), focus: whole || !f ? null : f.key };
  };
  /** After every change: note what is on screen. A window that was already on screen adds nothing (L53). */
  app.syncNav = () => {
    const v = visNow();
    if (!navState.lock) {
      const f = focused();
      note(nav, v.wall || !f ? WALL : entryOf(f), navState.lastVis);
    }
    navState.lastVis = v;
    /* the place changed: tell the host, which puts it in the address (it was told once already when it came from the host) */
    /* a thread beside its chat keeps the chat's address, so a reload does not put the thread in the chat's place */
    const at = focused()?.beside ? S.stage.panes[0] : focused();
    const place = v.wall || !at ? "" : placeOf(at);
    if (S.space && place !== app.placeState.last) {
      app.placeState.last = place;
      app.ctx.onAction({ type: "history", place });
    }
  };
  /** The host asks to be at a place (the browser's Back or Forward, or a pasted link). Until the projects are read a place waits. */
  app.goPlace = (place) => {
    if (place === app.placeState.last && app.placeState.last !== null) return;
    if (!S.space) {
      app.placeState.pending = place;
      return;
    }
    app.placeState.last = place;
    const t = targetOf(place);
    app.closeLayers();
    if (!t) {
      toggleWall(S.stage, true);
      return app.renderStage();
    }
    if (unlisted(t, known(app))) {
      const still = staying(app);
      return void findProject(app, t.id!).then((found) => void (still() && (found ? app.go(t) : app.lose())));
    }
    const p = paneFor(t, known(app));
    if (!p) return app.renderStage();
    const at = S.stage.panes.findIndex((x) => x.key === p.key);
    const have = allPanes(S.stage).find((x) => x.key === p.key);
    if (have && p.view !== have.view) {
      /* the same window at another thread, also when it was set aside */
      have.view = p.view;
      have.target = p.target;
      app.live.get(have.key)?.surface?.update({ view: p.view ?? "home" });
    }
    if (have && have.at !== p.at) {
      /* the same window at another thing inside it */
      have.at = p.at;
      have.target = p.target;
      app.live.get(have.key)?.surface?.update({ id: p.at ?? have.id ?? "", ...(p.kind === "team" ? { view: p.view ?? "home" } : {}) });
    }
    // Team keeps its own place inside: choosing it again goes back to everyone
    if (at >= 0 && p.surface === "team" && !p.id && !p.at) app.live.get(p.key)?.surface?.update({ id: "" });
    swapIn(S.stage, p);
    app.renderStage();
  };
  const applyEntry = (e: Entry): void => {
    if (e.wall) return void toggleWall(S.stage, true);
    const st = S.stage;
    const at = st.panes.findIndex((p) => p.key === e.key);
    if (at >= 0) {
      focusPane(st, at);
      st.wallOver = false;
      return;
    }
    const aside = allPanes(st).find((p) => p.key === e.key);
    const pane = aside ?? (e.target ? paneFor(e.target, known(app)) : null);
    if (pane) swapIn(st, pane);
  };
  app.closeLayers = () => {
    S.tray = false;
    S.menu = null;
    S.pal = null;
  };
  const move = (j: number): void => {
    const e = nav.list[j];
    if (!e) return;
    app.closeLayers(); // a press closes an open panel or menu as part of the same press
    navState.lock = true;
    try {
      applyEntry(e);
      nav.i = j;
      app.renderStage();
    } finally {
      navState.lock = false;
    }
  };
  app.goNav = (dir) => {
    const j = step(nav, dir, visNow());
    if (j == null) return false;
    move(j);
    return true;
  };
  app.goTo = move;
}
