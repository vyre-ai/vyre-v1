// Drawing the windows: each window's element and surface are made once and reused; a draw changes only the head, the classes and the order.
// A window's body is another surface, mounted by name through ctx.mountSurface; when that name is not registered yet it shows its name, quietly.
import type { App, Live } from "./app.ts";
import { boxWords, followWords, giveBack, showBox, tellOwnBox } from "./box.ts";
import { addHtml, setHtml, swapHtml } from "./dom.ts";
import { allPanes, backToFiles, besideChat, closeBeside, pageOn, roomPane } from "./stage.ts";
import { tabRowHtml } from "./view.ts";
import { hostSides, oneSide, sideEl } from "./activity.ts";
import { fitTabs } from "./tabs.ts";
import { nextNotice } from "../notice.ts";
import type { Pane } from "./stage.ts";
import type { SurfaceCtx } from "./types.ts";
import { esc, ic } from "./util.ts";
import { chatsSeen } from "./old-work.ts";
import { hasMore } from "../more.ts";
import { moreWindow } from "./stage.ts";
import { convPathHtml } from "./path-steps.ts";
import { headHtml } from "./windows.ts";
import { backToPlace, notePlace } from "./keep-place.ts";

/** A failure a surface reports shows once, in its window, as one quiet line (notice.ts has the rule for repeats). */
export function noticeFor(app: App, p: Pane, a: Record<string, unknown>): void {
  const next = nextNotice(app.notices.get(p.key), a, app.ctx.now());
  if (!next) return;
  app.notices.set(p.key, next);
  const art = app.live.get(p.key)?.article;
  if (art) drawNotice(app, p.key, art);
}
/** What failed has since gone through, so its notice and its Try again are gone. */
function dropNotice(app: App, key: string, what: string): void {
  if (app.notices.get(key)?.what !== what) return;
  app.notices.delete(key);
  app.live.get(key)?.article.querySelector(".x7-notice")?.remove();
}
function drawNotice(app: App, key: string, art: HTMLElement): void {
  art.querySelector(".x7-notice")?.remove();
  const n = app.notices.get(key);
  if (!n) return;
  const retry = n.retry ? `<button class="ib" data-act="notice-retry" data-key="${esc(key)}" aria-label="Try again" title="Try again">${ic("reload")}</button>` : "";
  const html = `<div class="x7-notice" role="status"><span>${esc(n.sentence)}</span><span class="sp"></span>${retry}<button class="ib" data-act="notice-x" data-key="${esc(key)}" aria-label="Dismiss" title="Dismiss">${ic("close")}</button></div>`;
  const head = art.querySelector(".sg-ph");
  if (head) addHtml(head, "afterend", html);
}

/** A page says which folders are open inside it. */
function wayIn(app: App, p: Pane, steps: unknown): void {
  const mine = allPanes(app.S.stage).find((x) => x.key === p.key);
  if (!mine || !Array.isArray(steps) || JSON.stringify(steps) === JSON.stringify(mine.crumbs ?? [])) return;
  mine.crumbs = steps as Array<{ id: string; name: string }>;
  app.renderStage();
}

/** The chat on screen may be renamed by this person: its window's title becomes a button. */
function renamableChat(app: App, p: Pane, id: string): void {
  const mine = allPanes(app.S.stage).find((x) => x.key === p.key);
  if (!mine || p.target.kind !== "chat" || mine.shown !== id || mine.renamable) return;
  mine.renamable = true;
  app.renderStage();
}
/** The room says which thread it shows and what it is called (onAction type "thread"): a chat window takes that name, never the raw id. A project's window keeps the project's own name. */
export function nameChat(app: App, p: Pane, a: Record<string, unknown>): void {
  const title = typeof a["title"] === "string" ? a["title"].trim() : "";
  if (p.target.kind === "project") return chatInProject(app, p, String(a["id"] ?? ""), title);
  if (!title || p.target.kind !== "chat") return;
  const st = app.S.stage;
  const mine = allPanes(st).find((x) => x.key === p.key);
  if (!mine) return;
  // another chat in the window starts as plain text until it says it may be renamed
  const id = String(a["id"] ?? "");
  const other = mine.shown !== id;
  if (mine.title === title && !(other && mine.renamable)) return void (mine.shown = id);
  if (other) [mine.renamable, mine.under] = [false, undefined];
  mine.shown = id;
  mine.title = title;
  mine.target = { ...mine.target, title };
  app.renderStage();
}

/** A project's window keeps the project's name; which of its chats is on screen is the next name on its path. */
function chatInProject(app: App, p: Pane, id: string, title: string): void {
  const mine = allPanes(app.S.stage).find((x) => x.key === p.key);
  if (!mine || (mine.shown === id && mine.chatName === title)) return;
  if (mine.shown !== id) mine.under = undefined;
  mine.shown = id;
  mine.chatName = title;
  app.renderStage();
}

/** The room says which chat the replies on screen hang under (onAction type "under"; none: an ordinary chat). */
function underChat(app: App, p: Pane, a: Record<string, unknown>): void {
  const mine = allPanes(app.S.stage).find((x) => x.key === p.key);
  if (!mine || mine.shown !== String(a["id"] ?? "")) return;
  const up = String(a["under"] ?? "");
  const next = up ? { id: up, title: String(a["title"] ?? "") || "Chat" } : undefined;
  if (mine.under?.id === next?.id && mine.under?.title === next?.title) return;
  mine.under = next;
  app.renderStage();
}

/** Somebody went to another chat inside a project's window (onAction type "went"): the address names it. The main chat is the project itself, and an address that already names it stays. */
function wentTo(app: App, p: Pane, a: Record<string, unknown>): void {
  const mine = allPanes(app.S.stage).find((x) => x.key === p.key);
  const id = String(a["id"] ?? "");
  if (!mine || mine.target.kind !== "project" || !id) return;
  const main = a["main"] === true;
  const turned = mine.chatMain !== main;
  mine.chatMain = main;
  if (mine.view === id) return void (turned && app.renderStage());
  const { view: _was, ...home } = mine.target;
  mine.view = a["main"] ? undefined : id;
  mine.target = mine.view ? { ...home, view: mine.view } : home;
  app.syncNav();
  app.renderStage();
}

/** The room says which agent its chat is with (onAction type "with"; no name: none). The window's top names them before the topic. */
export function withChat(app: App, p: Pane, a: Record<string, unknown>): void {
  const mine = allPanes(app.S.stage).find((x) => x.key === p.key);
  if (!mine || p.target.kind !== "chat") return;
  const id = String(a["agent"] ?? "");
  const name = String(a["name"] ?? "");
  const state: "working" | "needs" | undefined = a["state"] === "working" ? "working" : a["state"] === "needs" ? "needs" : undefined;
  const next = id && name ? { id, name, ...(a["main"] === true ? { main: true as const } : {}), ...(state ? { state } : {}) } : undefined;
  if (mine.withAgent?.id === next?.id && mine.withAgent?.name === next?.name && mine.withAgent?.main === next?.main && mine.withAgent?.state === next?.state) return;
  mine.withAgent = next;
  app.renderStage();
}

/** A screen that shows one thing by name (an agent\x27s page) calls its window after it. */
export function nameWindow(app: App, key: string, title: string): void {
  const st = app.S.stage;
  const mine = allPanes(st).find((x) => x.key === key);
  if (!mine || !title || mine.title === title) return;
  mine.title = title;
  app.renderStage();
}

/** A window moved to something inside itself (the Forum to a post, or back to its list with ""): the address follows, and the window stays. `view`: the part of an agent's page that is open. */
export function moveWithin(app: App, key: string, id: string, view?: string): void {
  const st = app.S.stage;
  const p = allPanes(st).find((x) => x.key === key);
  if (!p) return;
  p.at = id && id !== p.id ? id : undefined;
  p.target = { ...p.target, at: p.at };
  if (p.kind === "team") p.view = p.target.view = view;
  app.attach.sync();
  app.syncNav();
}

export function installStage(app: App): void {
  const { S, ctx } = app;
  const projectOf = (id?: string) => S.projects.find((p) => p.id === id);
  // the part of Settings the address asked for: the first Settings window opens there, once
  const asked = (ctx.start ?? []).filter((t) => t.startsWith("page="));
  /* Settings, AI accounts with one account open: the surface id is the provider id, not the page id */
  const surfaceId = (p: Pane): string | undefined => (p.kind === "settings" && p.id === "ai" && p.at ? p.at : p.id);
  const surfCtx = (p: Pane): SurfaceCtx => {
    const sid = surfaceId(p);
    return {
      view: p.view ?? "home",
      ...(sid ? { id: sid } : {}),
      theme: S.theme,
      start: p.surface === "settings" ? asked.splice(0) : [],
      data: ctx.data,
      ...(p.conv ? { canBeside: () => !oneSide() } : {}),
      ...(p.beside ? { beside: true } : {}),
      ...(p.conv && !p.beside
        ? { onScreen: { list: () => besideChat(S.stage, p.key), close: (id) => { const gone = closeBeside(S.stage, p.key, id); if (gone) app.renderStage(); return gone; } } }
        : {}),
      now: () => ctx.now(),
      later: (ms, fn) => ctx.later(ms, fn),
      speechSocket: ctx.speechSocket,
      voiceSetup: ctx.voiceSetup,
      folders: ctx.folders,
      askAgent: (text) => void app.ask(text),
      onAction: (a) => {
        if (a.type === "away") return app.setAway(Boolean(a["on"]));
        // a page that is written into through the one box: the cursor goes there, if that page's window is the one in use
        if (a.type === "type-here") return void (S.stage.panes[S.stage.focus ?? 0]?.key === p.key && app.field.focus());
        if (a.type === "failed") return noticeFor(app, p, a);
        if (a.type === "sent") return dropNotice(app, p.key, String(a["what"] ?? ""));
        if (a.type === "thread") return nameChat(app, p, a);
        if (a.type === "crumbs") {
          // the open letter is part of the address too
          if (p.kind === "mail") moveWithin(app, p.key, (a["steps"] as Array<{ id: string }> | undefined)?.at(-1)?.id ?? "");
          return wayIn(app, p, a["steps"]);
        }
        // an open page of Settings is part of the address, so a reload keeps it and Back closes it
        if (a.type === "page" && p.kind === "settings") return moveWithin(app, p.key, a["id"] === "home" ? "" : String(a["id"] ?? ""));
        if (a.type === "went") return wentTo(app, p, a);
        if (a.type === "under") return underChat(app, p, a);
        if (a.type === "with") return withChat(app, p, a);
        if (a.type === "renamable") return renamableChat(app, p, String(a["id"] ?? ""));
        if (a.type === "title") return nameWindow(app, p.key, String(a["title"] ?? ""));
        if (a.type === "unsent") return giveBack(app, `${p.key} ${allPanes(S.stage).find((x) => x.key === p.key)?.at ?? ""}`, String(a["text"] ?? ""));
        if (a.type === "at") return moveWithin(app, p.key, String(a["id"] ?? ""), a["view"] === "work" ? "work" : undefined);
        ctx.onAction(a);
      },
      onOpen: (t, how) => {
        if (p.surface === "data" && t.kind === "files") backToFiles(S.stage, p.key);
        const there = app.go(t, how?.agent ? { ...how, from: p.key } : how);
        /* only an agent is told: a press has nothing to wait for */
        return how?.agent ? there : undefined;
      },
    };
  };
  const ensureLive = (p: Pane): Live => {
    const have = app.live.get(p.key);
    if (have) {
      have.pane = p;
      return have;
    }
    const article = document.createElement("article");
    article.className = p.beside ? "sg-pane x7-beside" : "sg-pane";
    setHtml(article, '<div class="sg-main"><div class="sg-ph"></div><div class="sg-pb"></div></div>');
    /* what an agent opened beside never takes the keyboard from the chat it was asked in */
    if (p.beside && p.byAgent) article.dataset["quiet"] = "";
    const body = article.querySelector(".sg-pb") as HTMLElement;
    let mountEl = body;
    if (p.conv) {
      setHtml(body, '<div class="x7-roomv"><div class="sg-talkwork scroll x7-roomchat"></div></div>');
      mountEl = body.querySelector(".x7-roomchat") as HTMLElement;
    }
    const activity = p.surface === "activity";
    const surface = !activity && ctx.mountSurface ? ctx.mountSurface(p.surface, mountEl, surfCtx(p)) : null;
    /* the guard every shell rule carries: the frame styles its own parts, never what a surface draws inside a window */
    if (surface) mountEl.classList.add("v2-sf");
    if (!surface && !activity) setHtml(mountEl, `<p class="x7-scre x7-quiet">${esc(p.surface)}</p>`);
    /* mounted on the whole of it first, so that Back inside the window has somewhere to go */
    if (p.at && p.at !== surfaceId(p)) surface?.update({ id: p.at, ...(p.view === "work" ? { view: p.view } : {}) });
    if (p.spot) surface?.update({ spot: p.spot });
    const l: Live = { pane: p, article, mount: mountEl, surface };
    app.live.set(p.key, l);
    followWords(app, l);
    return l;
  };
  app.renderStage = () => {
    const { stage: st } = S;
    const keep = new Set(allPanes(st).map((p) => p.key));
    for (const [k, l] of app.live) {
      if (keep.has(k)) continue;
      l.surface?.unmount();
      l.article.remove();
      app.live.delete(k);
      app.notices.delete(k);
    }
    const whole = st.panes.length === 0 || st.wallOver;
    const over = st.panes.length > 0 && st.wallOver;
    const { sg, stageEl, floor, home, panesEl, dock } = app;
    const came = whole && !sg.classList.contains("whole");
    sg.classList.toggle("whole", whole);
    sg.classList.toggle("staged", !whole);
    sg.classList.toggle("x7-over", over);
    const page = over ? undefined : pageOn(st);
    sg.classList.toggle("x7-page", !!page);
    sg.dataset["focus"] = String(st.focus ?? -1);
    /* a conversation on stage carries its own composer, so the stage runs to the bottom edge */
    sg.classList.toggle("x7-inroom", !!roomPane(st));
    stageEl.hidden = st.panes.length === 0 || over; // over the wall the windows are not drawn at all; their surfaces stay alive
    stageEl.className = `sg-stage n${Math.max(1, st.panes.length)}`;
    floor.hidden = !whole;
    home.classList.toggle("vn-alone", st.panes.length === 0 || !!page);
    home.classList.toggle("on", over);
    /* the mark lives in the stage while windows show (the stage's top edge is its anchor), and on the frame on the wall and over the windows */
    const homeAt = st.panes.length > 0 && !over && !page ? stageEl : sg;
    if (home.parentElement !== homeAt) {
      if (homeAt === stageEl) stageEl.prepend(home);
      else sg.append(home);
    }
    const children: Node[] = [panesEl.querySelector(".x7-nback") as Node];
    const handles = Array.from(panesEl.querySelectorAll(":scope > .x7-div"));
    st.panes.forEach((p, i) => {
      const a = ensureLive(p).article;
      a.className = `sg-pane${i === st.focus ? " focus" : ""}${!page && a.classList.contains("x7-notched") ? " x7-notched" : ""}${!page && a.classList.contains("vn-cut") ? " vn-cut" : ""}${p.beside ? " x7-beside" : ""}`;
      a.dataset["i"] = String(i);
      a.dataset["kind"] = p.kind;
      a.dataset["col"] = p.col;
      a.dataset["key"] = p.key;
      const g = st.grow[p.key];
      a.style.flexGrow = g ? String(g) : "";
      const head = a.querySelector(".sg-ph") as HTMLElement;
      if (page) {
        a.style.clipPath = "";
        delete (a as { __vn?: string }).__vn;
      }
      const row = page ? tabRowHtml({ screens: S.screens, screen: S.screen, dashboard: S.dashboard, tasks: app.ctx.older !== undefined }, p.kind) : undefined;
      swapHtml(head, headHtml(p, { row, i, stage: st, project: projectOf(p.project), inUse: !!p.conv && !!(p.project || p.withAgent) && app.chrome.shows(projectOf(p.project), p.project, p.withAgent?.id), more: hasMore(moreWindow(p), app.ctx.older) }));
      const room = p.of ? app.live.get(p.of) : undefined;
      if (room) {
        const el = sideEl(app, room);
        const body = a.querySelector(".sg-pb") as HTMLElement;
        if (el.parentElement !== body) body.replaceChildren(el);
      }
      drawNotice(app, p.key, a);
      if (p.conv) {
        const proj = projectOf(p.project);
        const rv = a.querySelector(".x7-roomv") as HTMLElement;
        rv.querySelector(".x7-capslot")?.remove();
        addHtml(rv, "afterbegin", convPathHtml(p, proj, i));
        /* the pill stops short of the head's icons (40 px each); on the first window its left edge clears the notch (see footer.css) */
        /* a narrow window with a thread beside puts two of the main chat's icons away (footer.css), so they take no room */
        const tight = !!st.panes[i + 1]?.beside && matchMedia("(max-width:1279px)").matches;
        const icons = a.querySelectorAll(tight ? '.sg-ph button:not([data-act="work"],[data-act="fill"])' : ".sg-ph button").length;
        /* the thread picker and the chat's own buttons sit between the pill and the icons, so the pill stops short of them too (footer.css) */
        const clear = icons * 40 + 12;
        a.style.setProperty("--x7-head-r", `${clear}px`);
        (rv.querySelector(".x7-capslot") as HTMLElement).style.right = `calc(${clear}px + var(${proj ? "--x7-pick" : "--x7-btns"}))`;
      }
      children.push(a);
      if (i < st.panes.length - 1) {
        const d = (handles.shift() as HTMLElement | undefined) ?? document.createElement("div");
        d.className = "x7-div";
        d.title = "Drag to resize, or use the left and right arrows";
        d.tabIndex = 0;
        d.setAttribute("aria-label", "Width of the windows beside it");
        d.setAttribute("role", "separator");
        d.setAttribute("aria-orientation", "vertical");
        children.push(d);
      }
    });
    /* a window that stays is not taken out and put back: that drops the keyboard's place and its scroll */
    for (const c of Array.from(panesEl.childNodes)) if (!children.includes(c)) { notePlace(c as Element); c.remove(); }
    children.forEach((c, i) => {
      if (panesEl.childNodes[i] !== c) panesEl.insertBefore(c, panesEl.childNodes[i] ?? null);
      backToPlace(c as Element);
    });
    panesEl.classList.toggle("x7-divs", st.panes.length > 1);
    panesEl.classList.toggle("x7-foc0", st.focus === 0);
    const arts = st.panes.map((p) => (app.live.get(p.key) as Live).article);
    arts.forEach((a) => a.classList.remove("x7-chatside", "x7-chatdef", "x7-resside"));
    if (st.panes.length === 2 && st.panes[0]?.conv && !st.panes[1]?.conv) {
      (arts[0] as HTMLElement).classList.add("x7-chatside");
      (arts[1] as HTMLElement).classList.add("x7-resside");
      if (!st.grow[(st.panes[0] as Pane).key]) (arts[0] as HTMLElement).classList.add("x7-chatdef");
    }
    /* each head is in the page now, so its tabs can be measured */
    for (const a of arts) fitTabs(a.querySelector(".sg-ph") as HTMLElement);
    hostSides(app);
    /* the floating composer is for the wall and for a window with no conversation beside it; a conversation has its own inside its window */
    showBox(app);
    tellOwnBox(app);
    boxWords(app);
    /* coming back to Home: what a window did meanwhile (a file asked about) is on it */
    if (came) app.renderWall();
    app.attach.sync();
    app.syncNav();
    app.renderTop();
    app.renderLayers();
    app.notch.fit();
    chatsSeen(app);
  };
}
