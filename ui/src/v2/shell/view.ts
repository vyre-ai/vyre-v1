// Markup for the frame's static parts: the top line, the wall, the composer. Pure functions of state.
// Every value from data goes through esc(); the rest is fixed markup copied from the prototype's host (next-b b8zz4-stage, b8zz5-seven).
import { archivedProjectsHtml } from "./project-archive.ts";
import type { Naming } from "./first-project.ts";
import type { Archived, Checklist, Counts, Project, Screen, Space, FileLine } from "./types.ts";

import { panelHtml } from "./card.ts";
import type { MissedState } from "./missed.ts";
import { blockingHtml, checklistHtml, fileLineHtml, headlineHtml } from "./home.ts";
import { beginHtml, type Hello, type Made } from "../begin.ts";
import { namingHtml } from "./first-project.ts";
import { oldCardsHtml, oldChatsHtml, oldLeftHtml, oldOfferHtml, oldPageHtml, openWork } from "./old-work.ts";
import type { OldState } from "./old-work.ts";
import { esc, faceHtml, ic, personHtml } from "./util.ts";

export interface TopState {
  space: Space | null;
  counts: Counts;
  awayOn: string | null;
  tray: boolean;
  /** Lines of a catch-up not yet read: with nothing waiting, they keep the panel one press away. */
  news?: number | undefined;
  canBack: boolean;
  canFwd: boolean;
  backTip: string;
  fwdTip: string;
  /** Windows set aside. Nothing shown at zero. */
  minimized: number;
  ovOpen: boolean;
}

/** State said in words ("Away since 14:20"): no pill, no dot (kernel L48). */
const tw = (cls: string, attrs: string, text: string): string => `<button class="x7-tw ${cls}" ${attrs} aria-label="${esc(text)}" title="${esc(text)}">${esc(text)}</button>`;

/** A count that opens something: an icon and a number, its words for the pointer and the screen reader (L59). */
const tc = (cls: string, attrs: string, icon: string, n: number, words: string): string => `<button class="x7-tc ${cls}" ${attrs} aria-label="${esc(words)}" title="${esc(words)}">${ic(icon)}<b>${n}</b></button>`;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function topHtml(t: TopState): string {
  const c = t.counts;
  const run = c.running > 0 ? tc("x7-runw", 'data-act="open-running"', "reload", c.running, `${c.running} running`) : "";
  const need = t.awayOn
    ? tw("sg-need x7-awayw", 'data-act="away-toggle"', `Away since ${t.awayOn}`)
    : c.needs > 0
      ? tc(`sg-need am${t.tray ? " on" : ""}`, 'data-act="tray"', "inbox", c.needs, c.needs === 1 ? "1 needs you" : `${c.needs} need you`)
      : t.news
        ? tc(`sg-need${t.tray ? " on" : ""}`, 'data-act="tray"', "inbox", t.news, `${t.news} while you were away`)
        : "";
  const msg = c.messages > 0 ? tc("x7-msgw", 'data-act="open-mail"', "envelope", c.messages, plural(c.messages, "new message", "new messages")) : "";
  const me = t.space ? `<button class="sg-me" data-act="me" aria-label="Account" title="Account" aria-haspopup="menu">${personHtml(t.space.me, 28)}</button>` : "";
  return `<button class="x7-nav x7-back${t.canBack ? "" : " off"}" data-act="back" aria-label="${esc(t.backTip)}" title="${esc(t.backTip)}"${t.canBack ? "" : ' tabindex="-1" aria-disabled="true"'}>${ic("back")}</button>`
    + `<button class="x7-nav x7-fwd${t.canFwd ? "" : " off"}" data-act="fwd" aria-label="${esc(t.fwdTip)}" title="${esc(t.fwdTip)}"${t.canFwd ? "" : ' tabindex="-1" aria-disabled="true"'}>${ic("back")}</button>`
    + `<button class="sg-space" data-act="nav" title="Go to" aria-haspopup="menu"><b class="sg-n">${esc((t.space?.name ?? " ").slice(0, 1))}</b><span>${esc(t.space?.name ?? "")}</span></button>`
    + `<span class="x7-state">${[run, need, msg].filter(Boolean).join("")}</span><span class="sp"></span><span class="sp"></span>`
    + (t.minimized > 0 ? tc("x7-ov x7-aside" + (t.ovOpen ? " on" : ""), 'data-act="ov"', "panes", t.minimized, t.minimized + " minimized") : "")
    + `<button class="ib sg-search" data-act="search" aria-label="Search" title="Search (Cmd K)">${ic("search")}</button>${me}`;
}

export interface WallState {
  aside?: number | undefined;
  projects: Project[];
  screens: Screen[];
  screen: number;
  openAsk: string | null;
  checklist?: Checklist | null;
  checklistOpen?: boolean; naming?: Naming | null;
  /** The company has a Dashboard page: it is a tab. Without one it is offered under +. */
  dashboard?: boolean;
  /** Greets a person who has made no agent yet, with their own words. */
  hello?: Hello | undefined;
  /** The agents somebody made. */
  made?: readonly Omit<Made, "face">[];
  /** Work found in the person's old chats, and the time its days are counted from. */
  old?: OldState; now?: number;
  /** The Space on this computer that holds the person's old chats, while a company's Home says so. */
  chatsIn?: string;
  /** The archived projects, listed under the cards of the first screen. */
  archived?: readonly Archived[]; archivedOpen?: boolean;
  /** The answer being given to a goal that missed its date. */
  missed?: MissedState;
  /** This person may open the task list. */
  tasks?: boolean;
  /** How many things need the person; null until both they and the projects have been read, so the headline never claims what it does not know. */
  needs?: number | null;
  fileLine?: FileLine | null;
  /** the ideas card, already drawn (ideas.ts) */
  ideas?: string;
  /** the question above the box */
  asked?: string;
  /** Why the thing a link asked for is not on the screen. */
  lost?: string;
  /** The projects could not be read, and why, so a screen is never called empty when nothing is known. */
  down?: "offline" | "failed" | null;
}

/** Projects that need the person come first on a screen; otherwise the order the screen holds. */
export const wallOrder = (ids: string[], byId: Map<string, Project>): Project[] =>
  ids
    .map((id, k) => [byId.get(id), k] as const)
    .filter((q): q is readonly [Project, number] => !!q[0])
    .sort((a, b) => (a[0].ask ? 0 : 1) - (b[0].ask ? 0 : 1) || a[1] - b[1])
    .map((q) => q[0]);

/* a project that is only drafted or planned has not started: the first steps still help then */
const underWay = (p: Project): boolean => !/^(Draft|Planning|)$/.test(p.trend);

/** A project that exists has been opened, whatever the server has ticked off: the step is not asked again. */
const opened = (c: Checklist | null, any: boolean): Checklist | null =>
  c && any ? { ...c, items: c.items.map((i) => (i.key === "open_first_project" ? { ...i, done: true } : i)) } : c;

/** Home's tab row: the screens of projects, then the pages. A page draws it too, with its own name lit. */
export function tabRowHtml(w: { screens: WallState["screens"]; screen: number; dashboard?: WallState["dashboard"]; tasks?: WallState["tasks"] }, page = ""): string {
  /* Tasks is part of Work, so the screen stays lit there */
  const lit = !page || page === "tasks";
  const tabs = w.screens.map((sc, i) => {
    const on = lit && i === w.screen;
    return `<button class="${on ? "on" : ""}"${on ? ' aria-current="page"' : ""} data-act="screen" data-s="${i}">${esc(sc.name)}</button>`;
  }).join("");
  const tool = (k: string, name: string): string => `<button class="${k === page ? "on" : ""}"${k === page ? ' aria-current="page"' : ""} data-act="open-tool" data-k="${k}">${name}</button>`;
  const add = `<button class="add" data-act="screen-new" data-s="new" title="Add" aria-label="Add" aria-haspopup="menu">${ic("plus")}</button>`;
  const more = page === "tasks"
    ? `<span class="sp"></span><button class="x7-altb" data-act="screen" data-s="${w.screen}">See projects</button>`
    : w.tasks ? '<span class="sp"></span><button class="x7-altb" data-act="see-tasks">See tasks</button>' : "";
  return `<div class="x7-sh"><span class="x7-scrn">${tabs}${tool("team", "Team")}${tool("forum", "Forum")}${tool("files", "Files")}${w.dashboard ? tool("dashboard", "Dashboard") : ""}${add}</span>${more}</div>`;
}

export function wallHtml(w: WallState): string {
  /* when the projects could not be read, that is what Home says: old work does not hide it */
  const old = w.old?.work.length && !w.down ? w.old : null;
  const now = w.now ?? 0;
  const page = old && openWork(old);
  if (page) return `<div class="x7-wall">${oldPageHtml(page, old, now)}</div>`;
  const byId = new Map(w.projects.map((p) => [p.id, p]));
  const head = tabRowHtml(w);
  const placed = new Set(w.screens.flatMap((s) => s.items));
  const loose = w.projects.filter((p) => !placed.has(p.id)).map((p) => p.id);
  const none = w.down
    ? `<p class="x7-scre">${w.down === "offline" ? "You're offline." : "Couldn't load this."} <button data-act="wall-again">Try again</button></p>`
    : '<p class="x7-scre">Nothing on this screen yet.</p>';
  const screens = w.screens
    .map((sc, k) => {
      const ids = k === 0 ? loose.concat(sc.items) : sc.items;
      const ours = wallOrder(ids, byId).map((p) => `<div class="x7-wg p" data-w="p:${esc(p.id)}">${panelHtml(p, w.openAsk, w.missed, w.now)}</div>`).join("");
      /* no project yet, and we know it: the one beginning stands where the headline and the first steps would */
      const begin = k === 0 && !w.down && w.needs != null && !w.projects.length;
      const cards = ours + (k === 0 && old ? oldCardsHtml(old, now, begin) : "");
      // under what the person has to do, never at the foot of an empty Home: the last talks stand over it there
      const chats = w.chatsIn && !w.down ? oldChatsHtml(w.chatsIn) : "";
      const lead = k !== 0 ? "" : (w.lost ? `<p class="x7-scre" role="status">${esc(w.lost)}</p>` : "")
        + (w.needs != null && (!begin || w.needs > 0) ? headlineHtml({ needs: w.needs, projects: w.projects, aside: w.aside }) : "")
        + (w.fileLine ? fileLineHtml(w.fileLine) : "")
        + (begin ? "" : (w.ideas ?? ""))
        + (!old ? "" : begin && !w.needs ? oldOfferHtml(old) : oldLeftHtml(old))
        + (w.naming ? namingHtml(w.naming) : "")
        + (begin ? blockingHtml(w.checklist ?? null) + chats + (w.naming || old ? "" : beginHtml("data-act", (w.made ?? []).map((a) => ({ ...a, face: faceHtml({ id: a.id, name: a.name }, 32) })), w.checklist?.items.some((i) => i.key === "connect_ai_account" && !i.done) ?? false, w.hello)) : w.projects.some(underWay) ? blockingHtml(w.checklist ?? null) : checklistHtml(opened(w.checklist ?? null, w.projects.length > 0), w.checklistOpen ?? false))
        + (begin ? "" : chats);
      return `<div class="x7-screen" data-s="${k}">${lead}<div class="x7-wgrid">${cards}</div>${cards || begin ? "" : none}${k === 0 && !w.down ? archivedProjectsHtml(w.archived ?? [], w.archivedOpen ?? false) : ""}</div>`;
    })
    .join("");
  return `<div class="x7-wall">${head}<div class="x7-screens">${screens}</div></div>`;
}

/** The one composer: plus, who it speaks to, the field, send. */
export function composerHtml(placeholder: string): string {
  return `<div class="sg-dockbar"><div class="x7-go"></div><div class="hq-at"></div><div class="sg-comp v-box"><div class="cx-words"><textarea class="field x7-field" rows="1" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" autocomplete="off"></textarea></div><div class="cx-tools"><button class="ib" data-act="plus" aria-label="Add" title="Add">${ic("plus")}</button><button class="ib" data-act="open-folder" data-box="1" aria-label="Who answers, AI account, folder" title="Who answers, AI account, folder">${ic("opts")}</button><span class="x7-to2"></span><span class="cx-gap"></span><button class="send" data-act="send" aria-label="Send" title="Send">${ic("up")}</button></div></div></div>`;
}

