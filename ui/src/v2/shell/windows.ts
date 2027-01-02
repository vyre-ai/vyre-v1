// Markup for windows: the head of a window. Pure functions; every value from data goes through esc().
import { pathHtml } from "./path.ts";
import type { Pane, Stage } from "./stage.ts";
import { isSolo, TOOLS } from "./stage.ts";
import { tabsHtml } from "./tabs.ts";
import type { Project } from "./types.ts";
import { esc, ic } from "./util.ts";

export interface HeadOpts {
  /** Home's tab row, when the window is a page. */
  row?: string | undefined;
  i: number;
  stage: Stage;
  project?: Project | undefined;
  /** One of this chat's agents is using Chrome. */
  inUse?: boolean | undefined;
  /** This window has lines behind "More". */
  more?: boolean | undefined;
}
const btn = (act: string, i: number, icon: string, label: string, extra = ""): string =>
  `<button class="ib${extra ? " " + extra : ""}" data-act="${act}" data-id="${i}" aria-label="${esc(label)}" title="${esc(label)}">${ic(icon)}</button>`;

/** What F does in this stage, in words; nothing when one window is open and none waits. */
export const fillWords = (st: Stage): string => (isSolo(st) ? "Bring the others back" : st.panes.length > 1 ? "Fill the window" : "");

/** The one head of a window: icon, title, state; at the right icons only (expand, minimise, close). A conversation has its breadcrumb instead of a title. */
export function headHtml(p: Pane, o: HeadOpts): string {
  const solo = isSolo(o.stage);
  /* a chat has one button of its own and the cross: the rest is in its Chat options (room/view.ts). A thread beside its chat draws no options, so it keeps them here */
  const chat = !!p.conv && !p.beside;
  const fill = chat ? "" : fillWords(o.stage);
  const fs = fill ? btn("fill", o.i, solo ? "shrink" : "grow", fill, "x7-fs").replace(/title="([^"]*)"/, `title="$1 (F)"`) : "";
  /* a project's chat opens the project's browsers and terminals, any other that agent's own; it is lit while one of them uses Chrome */
  /* beside another window the chat is narrow: its name needs the room, and the three dots have this as a line (room/chatmenu.ts) */
  const narrow = o.i === 0 && o.stage.panes.length === 2 && !o.stage.panes[1]?.conv;
  const work = p.conv && !narrow && (p.project || p.withAgent) ? btn("work", o.i, "monitor", "Browser and terminal", o.inUse ? "x7-wk on" : "x7-wk") : "";
  /* a window called after what is open in it (an agent's page) starts its path with the place */
  const place = p.crumbs?.at(-1)?.name === p.title ? (TOOLS[p.kind]?.title ?? p.title) : p.title;
  const way = !p.conv && p.crumbs?.length ? pathHtml([{ name: place, menu: "root", act: "path-at", id: "" }, ...p.crumbs.map((c) => ({ name: c.name, act: "path-at", id: c.id }))]) : "";
  const tabbed = o.i > 0 && o.stage.tabs.length > 1;
  const title = tabbed
    ? tabsHtml(o.stage)
    : p.conv
    ? ""
    : way ? way
    : `<span class="sg-ic x7-ic">${ic(p.icon)}</span><div class="sg-pt"><b dir="auto">${esc(p.title)}</b>${p.state ? `<span>${esc(p.state)}</span>` : ""}</div>`;
  const more = o.more ? btn("more", o.i, "more", "More", "x7-mb") : "";
  /* a page carries Home's tab row in place of a window's name, and is not minimised or closed */
  if (o.row) return `<div class="sg-ph x7-pagehead" data-act="focus" data-id="${o.i}"><div class="x7-pagein">${o.row}${way || more ? `<div class="x7-pageway${way ? "" : " only"}">${way}<span class="sp"></span>${more}</div>` : ""}</div></div>`;
  return `<div class="sg-ph" data-act="focus" data-id="${o.i}">${title}${tabbed ? "" : `<span class="sp"></span>`}${work}${fs}${more}${chat ? "" : btn("shelve", o.i, "minus", "Minimise")}${tabbed ? "" : btn("close", o.i, "close", "Close")}</div>`;
}
