// Drawing the frame's parts: the top line, the wall, and the layers over them (account menu, need-you panel, history list, search).
import { moreHtml } from "../more.ts";
import { moreWindow } from "./stage.ts";
import type { App } from "./app.ts";
import { addHtml, setHtml } from "./dom.ts";
import { recent, step } from "./nav.ts";
import { accountHtml, addMenuHtml, historyHtml, paletteHtml, trayHtml } from "./panels.ts";
import { roomPane } from "./stage.ts";
import { topHtml, wallHtml } from "./view.ts";
import type { TopState } from "./view.ts";

export function installRender(app: App): void {
  const { S, top, flIn, sg } = app;
  const visNow = () => {
    const st = S.stage;
    const f = st.focus != null ? st.panes[st.focus] : undefined;
    const whole = st.panes.length === 0 || st.wallOver;
    return { wall: whole, keys: st.panes.map((p) => p.key), focus: whole || !f ? null : f.key };
  };
  const topState = (): TopState => {
    const b = step(app.nav, -1, visNow());
    const f = step(app.nav, 1, visNow());
    return {
      space: S.space,
      counts: S.counts,
      awayOn: S.awayOn,
      tray: S.tray,
      canBack: b != null,
      canFwd: f != null,
      backTip: b != null ? "Back to " + (app.nav.list[b]?.title ?? "") : "Back",
      fwdTip: f != null ? "Forward to " + (app.nav.list[f]?.title ?? "") : "Forward",
      quietNeed: !!roomPane(S.stage),
      minimized: S.stage.shelf.length,
      ovOpen: S.ov,
    };
  };
  app.renderTop = () => {
    const menu = S.menu === "me" && S.space ? accountHtml({ me: S.space.me, spaces: S.spaces, away: S.awayOn !== null, role: S.account?.role, email: S.email ?? undefined }) : "";
    setHtml(top, topHtml(topState()) + menu);
    top.querySelector(".sg-me")?.setAttribute("aria-expanded", String(S.menu === "me"));
  };
  app.renderWall = () => {
    const sc = flIn.querySelector<HTMLElement>(".x7-screens");
    const left = sc ? sc.scrollLeft : 0;
    const typing = document.activeElement?.classList.contains("x7-newname") === true;
    setHtml(flIn, wallHtml({ projects: S.projects, screens: S.screens, screen: S.screen, openAsk: S.openAsk, checklist: S.checklist, checklistOpen: S.checklistOpen, naming: S.naming, lost: S.lost, made: S.made, dashboard: S.dashboard, tasks: typeof app.ctx.older?.("tasks") === "function", needs: S.read.projects && S.read.needs ? S.counts.needs : null, down: S.read.failed ? (navigator.onLine === false ? "offline" : "failed") : null }));
    const next = flIn.querySelector<HTMLElement>(".x7-screens");
    if (next) next.scrollLeft = left;
    const name = typing ? flIn.querySelector<HTMLInputElement>(".x7-newname") : null;
    name?.focus();
    name?.setSelectionRange(name.value.length, name.value.length);
  };
  /** The need-you panel, the search palette and the history list sit over the frame; drawn after everything else. */
  app.renderLayers = () => {
    sg.querySelectorAll(".sg-trayscrim, .sg-tray, .x7-hist, .x7-more, .x7-addm").forEach((n) => n.remove());
    if (S.tray) {
      addHtml(sg, "beforeend", trayHtml({ asks: S.catchup ? S.catchup.asks : S.asks, projects: S.projects, dark: S.theme === "dark", away: !!S.awayOn, catchup: S.catchup, now: app.ctx.now(), picked: S.picked }));
    }
    if (S.menu && typeof S.menu === "object" && "more" in S.menu) {
      const { key, x, y } = S.menu.more;
      const p = S.stage.panes.find((q) => q.key === key);
      if (p) addHtml(sg, "beforeend", moreHtml(moreWindow(p, S.projects), app.ctx.older, x, y));
    }
    if (S.menu && typeof S.menu === "object" && "add" in S.menu) addHtml(sg, "beforeend", addMenuHtml(S.menu.add.x, S.menu.add.y, S.dashboard));
    if (S.menu && typeof S.menu === "object" && "hist" in S.menu) {
      const items = recent(app.nav, 8).map((r) => ({ index: r.index, title: r.entry.title, here: r.index === app.nav.i }));
      addHtml(sg, "beforeend", historyHtml(items, S.menu.hist.x, S.menu.hist.y));
    }
    app.drawPalette(false);
  };
  app.drawPalette = (keepInput) => {
    const have = sg.querySelector<HTMLElement>(".pal");
    if (!S.pal) {
      sg.querySelectorAll(".scrim, .pal").forEach((n) => n.remove());
      return;
    }
    const html = paletteHtml({ q: S.pal.q, hits: S.pal.hits, sel: S.pal.sel });
    if (have && keepInput) {
      const tmp = document.createElement("div");
      setHtml(tmp, html);
      setHtml(have.querySelector(".pal-l") as HTMLElement, (tmp.querySelector(".pal-l") as HTMLElement).innerHTML);
      return;
    }
    sg.querySelectorAll(".scrim, .pal").forEach((n) => n.remove());
    addHtml(sg, "beforeend", html);
    sg.querySelector<HTMLInputElement>(".x7-palq")?.focus();
  };
  app.join = () => {
    S.projects = S.raw.map((p) => ({ ...p, ask: S.asks.find((a) => a.project === p.id) ?? p.ask }));
  };
  app.render = () => {
    app.root.dataset["theme"] = S.theme;
    app.renderWall();
    app.renderStage();
  };
}
