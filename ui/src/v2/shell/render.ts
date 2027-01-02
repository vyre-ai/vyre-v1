import { ic } from "./util.ts";
// Drawing the frame's parts: the top line, the wall, and the layers over them (account menu, need-you panel, history list, search).
import { paintTiles } from "./card.ts";
import { fitRows } from "./fit-rows.ts";
import { ideas } from "./ideas.ts";
import { fileLines } from "./file-line.ts";
import { moreHtml } from "../more.ts";
import { moreWindow } from "./stage.ts";
import type { App } from "./app.ts";
import { addHtml, setHtml } from "./dom.ts";
import { recent, step } from "./nav.ts";
import { withRequests } from "./home.ts";
import { lookNow } from "../look.ts";
import { recentFolders } from "../files/folder-memory.ts";
import { folderMenuHtml } from "../files/folder-menu.ts";
import { accountHtml, addMenuHtml, historyHtml, navHtml, paletteHtml, trayHtml, unreadMenuHtml } from "./panels.ts";
import { topHtml, wallHtml } from "./view.ts";
import { chatsSeen } from "./old-work.ts";
import { drawPath } from "./path-open.ts";
import { windowsHtml } from "./window-menu.ts";
import { recentHtml } from "./recent.ts";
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
      news: S.catchup ? S.catchup.did.length + S.catchup.changed.length + (S.catchup.stuck?.length ?? 0) : 0,
      canBack: b != null,
      canFwd: f != null,
      backTip: b != null ? "Back to " + (app.nav.list[b]?.title ?? "") : "Back",
      fwdTip: f != null ? "Forward to " + (app.nav.list[f]?.title ?? "") : "Forward",
      minimized: S.stage.shelf.length,
      ovOpen: S.menu === "windows",
    };
  };
  app.renderTop = () => {
    const menu = S.menu === "me" && S.space ? accountHtml({ me: S.space.me, spaces: S.spaces, away: S.awayOn !== null, awaySince: S.awayOn ?? undefined, role: S.account?.role, email: S.email ?? undefined, look: lookNow() }) : "";
    setHtml(top, topHtml(topState()) + menu);
    top.querySelector(".x7-ov")?.setAttribute("aria-expanded", String(S.menu === "windows"));
    top.querySelector(".sg-me")?.setAttribute("aria-expanded", String(S.menu === "me"));
    top.querySelector(".sg-space")?.setAttribute("aria-expanded", String(typeof S.menu === "object" && S.menu !== null && "nav" in S.menu));
  };
  const files = fileLines(app);
  const idea = ideas(app, flIn);
  app.dropFileLine = () => { files.stop(); idea.stop(); };
  /* fitting can shrink what is being watched (the ideas card), which may not happen while the watcher is being told: the next frame */
  const fit = (): void => { requestAnimationFrame(() => fitRows(sg, S.screen)); };
  /* a tile's picture is drawn to its real width, so again whenever the frame changes size */
  new ResizeObserver(() => { paintTiles(flIn, S.projects); fit(); }).observe(flIn);
  /* the height of the window changes the frame, not what is in it, and the floor gives up room when the last talks load under it */
  const room = new ResizeObserver(fit);
  room.observe(sg);
  room.observe(sg.querySelector(".sg-floor")!);
  app.renderWall = () => {
    app.readAside();
    const sc = flIn.querySelector<HTMLElement>(".x7-screens");
    const left = sc ? sc.scrollLeft : 0;
    /* the field being typed in keeps the focus and the place in the words */
    const at = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    const typing = [".x7-newname", ".x7-olddone", ".id-miss textarea"].find((c) => at?.matches(c));
    const day = !!at?.matches(".x7-mday") && flIn.contains(at); // a day has no place in the words
    const [from, to] = typing && at ? [at.selectionStart, at.selectionEnd] : [null, null];
    setHtml(flIn, wallHtml({ aside: S.aside.length, hello: S.hello, projects: S.projects, screens: S.screens, screen: S.screen, openAsk: S.openAsk, checklist: S.checklist, checklistOpen: S.checklistOpen, naming: S.naming && { ...S.naming, shared: S.shared }, lost: S.lost, fileLine: files.read(), ideas: idea.html(), made: S.made, old: S.old, chatsIn: S.chatsIn, archived: S.archived, archivedOpen: S.archivedOpen, missed: S.missed, now: app.ctx.now(), dashboard: S.dashboard, tasks: app.ctx.older !== undefined, needs: S.read.projects && S.read.needs ? S.counts.needs : null, down: S.read.failed ? (navigator.onLine === false ? "offline" : "failed") : null }));
    paintTiles(flIn, S.projects);
    chatsSeen(app);
    const next = flIn.querySelector<HTMLElement>(".x7-screens");
    if (next) next.scrollLeft = left;
    const field = typing ? flIn.querySelector<HTMLInputElement | HTMLTextAreaElement>(typing) : null;
    field?.focus();
    field?.setSelectionRange(from, to);
    if (day) flIn.querySelector<HTMLElement>(".x7-mday")?.focus();
    app.renderRecent();
  };
  app.renderRecent = () => {
    const go = sg.querySelector<HTMLElement>(".x7-go");
    /* Home only: the first screen, with no piece of old work open over it */
    if (go) setHtml(go, S.screen === 0 && !S.old.open ? recentHtml(S.recent, app.field.value, app.ctx.now()) : "");
    fitRows(sg, S.screen);
  };
  /** The need-you panel, the search palette and the history list sit over the frame; drawn after everything else. */
  app.renderLayers = () => {
    app.readAside();
    const layer = (html: string): void => {
      const from = sg.children.length;
      addHtml(sg, "beforeend", html);
      for (let i = from; i < sg.children.length; i++) sg.children[i]!.setAttribute("data-layer", "");
    };
    const day = !!document.activeElement?.matches(".sg-tray .x7-mday");
    const at = document.activeElement;
    const own = at instanceof HTMLInputElement && at.matches(".sg-tray .x7-own") ? { id: at.dataset["ask"] ?? "", from: at.selectionStart, to: at.selectionEnd } : undefined;
    /* the words a person opened on a card stay open, at the line they were reading */
    const opened = Array.from(sg.querySelectorAll<HTMLElement>(".sg-tray .x7-goes[open]")).map((n) => ({ id: n.closest<HTMLElement>(".dcard")?.dataset["id"], top: n.querySelector("div")?.scrollTop ?? 0 }));
    const folded = Array.from(sg.querySelectorAll<HTMLElement>(".sg-tray .x7-fold[open]")).map((n) => n.dataset["fold"]);
    const reading = document.activeElement?.matches(".sg-tray .x7-goes summary") ? document.activeElement.closest<HTMLElement>(".dcard")?.dataset["id"] : undefined;
    const had = sg.querySelector<HTMLElement>(".x7-winm");
    const wat = had ? Array.from(had.querySelectorAll("button")).indexOf(document.activeElement as HTMLButtonElement) : -1;
    const wtop = had?.scrollTop ?? 0;
    /* everything drawn here goes before it is drawn again, so a new menu cannot be left out of a list */
    sg.querySelectorAll("[data-layer]").forEach((n) => n.remove());
    drawPath(app);
    if (S.tray) {
      layer(trayHtml({ asks: S.asks, projects: S.projects, dark: S.theme === "dark", away: !!S.awayOn, catchup: S.catchup, undone: S.undone, now: app.ctx.now(), picked: S.picked, typed: S.typed, missed: S.missed, aside: S.aside, asideOpen: S.asideOpen }));
      /* words being written on a card stay under the hand, with the caret where it was */
      if (own) {
        const again = sg.querySelector<HTMLInputElement>(`.sg-tray .x7-own[data-ask="${CSS.escape(own.id)}"]`);
        again?.focus({ preventScroll: true });
        again?.setSelectionRange(own.from, own.to);
      }
      if (day) sg.querySelector<HTMLElement>(".sg-tray .x7-mday")?.focus();
      for (const n of Array.from(sg.querySelectorAll<HTMLDetailsElement>(".sg-tray .x7-fold"))) if (folded.includes(n.dataset["fold"])) n.open = true;
      for (const n of Array.from(sg.querySelectorAll<HTMLDetailsElement>(".sg-tray .x7-goes"))) {
        const id = n.closest<HTMLElement>(".dcard")?.dataset["id"], was = opened.find((o) => o.id === id);
        if (was) {
          n.open = true;
          n.querySelector("div")!.scrollTop = was.top;
        }
        if (reading !== undefined && reading === id) n.querySelector<HTMLElement>("summary")?.focus({ preventScroll: true });
      }
    }
    if (S.menu && typeof S.menu === "object" && "more" in S.menu) {
      const { key, x, y } = S.menu.more;
      const p = S.stage.panes.find((q) => q.key === key);
      if (p) layer(moreHtml(moreWindow(p), app.ctx.older, x, y));
    }
    if (S.menu && typeof S.menu === "object" && "add" in S.menu) layer(addMenuHtml(S.menu.add.x, S.menu.add.y, S.dashboard, S.screensKept));
    sg.querySelector(".x7-scrn .add")?.setAttribute("aria-expanded", String(!!S.menu && typeof S.menu === "object" && "add" in S.menu));
    if (S.menu && typeof S.menu === "object" && "unread" in S.menu) layer(unreadMenuHtml(S.menu.unread.rows, S.menu.unread.x, S.menu.unread.y));
    if (S.menu && typeof S.menu === "object" && "folders" in S.menu) layer(folderMenuHtml(S.menu.folders.x, S.menu.folders.y, ic("folder"), S.menu.folders.up, app.ctx.folders?.computer === true, S.menu.folders.box ? { who: ic("people"), ai: ic("bolt") } : undefined));
    if (S.menu && typeof S.menu === "object" && "nav" in S.menu) layer(navHtml(S.menu.nav.x, S.menu.nav.y, app.ctx.folders?.computer === true || recentFolders().length > 0));
    if (S.menu && typeof S.menu === "object" && "hist" in S.menu) {
      const items = recent(app.nav, 8).map((r) => ({ index: r.index, title: r.entry.title, here: r.index === app.nav.i }));
      layer(historyHtml(items, S.menu.hist.x, S.menu.hist.y));
    }
    if (S.menu === "windows") drawWindows(!had, wat, wtop);
    app.drawPalette(false);
  };
  /** Under the count, inside the frame; without a count (opened by its key) at the top right. */
  const drawWindows = (opened: boolean, at: number, scrolled: number): void => {
    addHtml(sg, "beforeend", windowsHtml(S.stage, { asks: S.asks, projects: S.projects, ...S.winLive }));
    const m = sg.querySelector<HTMLElement>(".x7-winm")!;
    m.setAttribute("data-layer", "");
    const b = top.querySelector(".x7-ov")?.getBoundingClientRect();
    if (b) {
      const base = sg.getBoundingClientRect();
      m.style.right = "auto";
      m.style.left = Math.max(8, Math.min(b.right - base.left - m.offsetWidth, base.width - m.offsetWidth - 8)) + "px";
      m.style.top = b.bottom - base.top + 6 + "px";
    }
    m.scrollTop = scrolled;
    const buttons = m.querySelectorAll<HTMLElement>("button");
    if (opened || at >= 0) (buttons[Math.max(0, Math.min(at, buttons.length - 1))] ?? m).focus({ preventScroll: !opened });
  };
  app.drawPalette = (keepInput) => {
    const have = sg.querySelector<HTMLElement>(".pal");
    if (!S.pal) {
      sg.querySelectorAll(".scrim, .pal").forEach((n) => n.remove());
      return;
    }
    const html = paletteHtml({ q: S.pal.q, hits: S.pal.hits, sel: S.pal.sel, only: S.pal.only, failed: S.pal.failed, oldFailed: S.pal.oldFailed, reading: S.pal.reading });
    if (have && keepInput) {
      const tmp = document.createElement("div");
      setHtml(tmp, html);
      setHtml(have.querySelector(".pal-l") as HTMLElement, (tmp.querySelector(".pal-l") as HTMLElement).innerHTML);
      have.querySelector(".pal-l .on")?.scrollIntoView({ block: "nearest" }); // the arrow keys walk a long list
      return;
    }
    sg.querySelectorAll(".scrim, .pal").forEach((n) => n.remove());
    addHtml(sg, "beforeend", html);
    sg.querySelector<HTMLInputElement>(".x7-palq")?.focus();
  };
  app.join = () => {
    S.projects = withRequests(S.raw, S.asks);
  };
  app.render = () => {
    app.root.dataset["theme"] = S.theme;
    app.renderWall();
    app.renderStage();
  };
}
