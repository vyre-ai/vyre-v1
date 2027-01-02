// The window model: what is open, what is set aside, what has the focus. Pure functions on one plain object, so the rules are tested without a browser.
// Rules (the panes drawing, prototype/vyre-panes.html; kernel L50): two things on screen at most, the chat left and one place right. Anything else opened is a tab
// of that place; nothing is closed for the person; what an agent opens while they read something waits as a tab marked new. Each conversation keeps its own tabs.
// Either side can fill the stage and be put back.
import type { Beside } from "../surface.ts";
import type { MoreWindow } from "../more.ts";
import type { Project } from "./types.ts";

export type Col = "read" | "list" | "full" | "conv";
export interface Pane {
  /** One window per key: "room.calls", "mail", "work.calls". */
  key: string;
  /** The data-kind of the window (styling hooks). */
  kind: string;
  /** The registry name of the surface that fills the body. */
  surface: string;
  id?: string | undefined;
  view?: string | undefined;
  title: string;
  icon: string;
  /** State in grey after the title, only when there is some to say ("Live", "3 waiting"). */
  state?: string | undefined;
  col: Col;
  /** A conversation: the head is the pill, not an icon and a title. */
  conv: boolean;
  /** a thread open beside the chat it was started from */
  beside?: boolean;
  /** The project a window belongs to. */
  project?: string | undefined;
  /** The chat in this window may be renamed by pressing its title; `shown` is which chat said so. */
  renamable?: boolean | undefined;
  shown?: string | undefined;
  /** The agent this chat is with, as its room says; its name stands before the topic at the top. */
  withAgent?: { id: string; name: string; main?: boolean | undefined; state?: "working" | "needs" | undefined } | undefined;
  /** A project's window: the name of the chat on screen, and whether that is the main one (the breadcrumb). */
  chatName?: string | undefined;
  chatMain?: boolean | undefined;
  /** The folders open inside a page, as the page said them: the way drawn after its name. */
  crumbs?: ReadonlyArray<{ id: string; name: string }> | undefined;
  /** The chat that the replies on screen hang under, when this person may read it. */
  under?: { id: string; title: string } | undefined;
  /** The one thing open inside the window (a post in the Forum): it has its own place, and the window stays the same. */
  at?: string | undefined;
  /** A chat: the message to show and mark, when it was opened at one. */
  spot?: { at: string; q: string } | undefined;
  /** The chat an Activity tab belongs to. */
  of?: string | undefined;
  /** A tab an agent added that the person has not looked at. */
  fresh?: boolean | undefined;
  /** The chat whose agent opened it: only that chat's agent may put it away. */
  byAgent?: string | undefined;
  /** What opens it again (history uses this when the window was closed). */
  target: Target;
}
export interface Stage {
  panes: Pane[];
  /** Conversations set aside. */
  shelf: Pane[];
  /** The tabs of the right side, in order; the one on screen is panes[1]. */
  tabs: Pane[];
  /** Which tab was in front, for when the side is shown again. */
  last: string | null;
  /** The tabs of the conversations not on screen, by their key. */
  kept: Record<string, { tabs: Pane[]; front: string | null }>;
  focus: number | null;
  /** When a window fills the stage, the one that went aside to make room (put back by "bring the others back"). */
  soloBack: Pane | null;
  /** The wall is over the windows. */
  wallOver: boolean;
  /** The chosen widths of a two-up, by window key. */
  grow: Record<string, number>;
}
export const newStage = (): Stage => ({ panes: [], shelf: [], tabs: [], last: null, kept: {}, focus: null, soloBack: null, wallOver: false, grow: {} });

export interface Target {
  kind: string;
  id?: string | undefined;
  view?: string | undefined;
  at?: string | undefined;
  /** The words that found `at`, in a chat: they are marked. */
  find?: string | undefined;
  /** A name to show when the thing is not a project (a chat with a person or an agent). */
  title?: string | undefined;
  /** A sentence to begin in its message box, once ("goal"). */
  begin?: string | undefined;
  /** The project a chat is the main chat of: the project opens, on that chat. */
  mainOf?: string | undefined;
  /** A thread opened beside its main chat, which stays. */
  beside?: boolean | undefined;
}
export const TOOLS: Record<string, { title: string; icon: string; col: Col; surface?: string }> = {
  huddle: { title: "Huddle", icon: "huddle", col: "read" },
  mail: { title: "Mail", icon: "envelope", col: "full" },
  run: { title: "Automations", icon: "reload", col: "read", surface: "autos" },
  running: { title: "Automations", icon: "reload", col: "read", surface: "autos" },
  autos: { title: "Automations", icon: "reload", col: "read" },
  loop: { title: "Automation", icon: "reload", col: "read", surface: "run" },
  library: { title: "Library", icon: "lib", col: "list" },
  learn: { title: "Learn", icon: "doc", col: "read" },
  settings: { title: "Settings", icon: "gear", col: "read" },
  work: { title: "Browser and terminal", icon: "monitor", col: "full" },
  goal: { title: "Overview", icon: "target", col: "read" },
  ledger: { title: "Activity", icon: "doc", col: "list" },
  data: { title: "Data", icon: "table", col: "full" },
  forum: { title: "Forum", icon: "forum", col: "read" },
  tv: { title: "TV", icon: "monitor", col: "full" },
  kits: { title: "Ready-made", icon: "apps", col: "read" },
  forms: { title: "Forms", icon: "apps", col: "read" },
  sites: { title: "Websites", icon: "apps", col: "read" },
  tasks: { title: "Tasks", icon: "check", col: "read" },
  calendar: { title: "Calendar", icon: "clock", col: "full" },
  files: { title: "Files", icon: "folder", col: "list" },
  file: { title: "File", icon: "doc", col: "read", surface: "view" },
  team: { title: "Team", icon: "people", col: "list" },
  ai: { title: "AI accounts", icon: "gauge", col: "read", surface: "settings" },
  computers: { title: "Compute Manager", icon: "monitor", col: "full" },
  skills: { title: "Skills and connectors", icon: "plug", col: "list", surface: "learn" },
  customize: { title: "Customize", icon: "opts", col: "read", surface: "settings" },
  apps: { title: "Apps", icon: "apps", col: "full", surface: "app" },
  sys: { title: "Settings", icon: "gear", col: "read", surface: "settings" },
};
/** Every screen there is (registry.ts, which the shell cannot import: it brings the stylesheets). The stage test keeps the two the same. */
export const SCREENS = new Set(["forum", "shell", "room", "library", "files", "data", "run", "make", "grow", "work", "view", "goal", "chrome", "learn", "vault", "ledger", "mail", "huddle", "phone", "app", "team", "autos", "settings", "start", "dashboard", "tv", "kits", "forms", "sites", "tasks", "calendar", "welcome", "computers"]);
/** Every kind of window there is: the tools above, and every screen that needs no entry there. */
export const WINDOW_KINDS: readonly string[] = [...new Set([...Object.keys(TOOLS), ...SCREENS])];
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The window a target opens, or null when it names a project that does not exist or a thing that has no screen. */
export function paneFor(t: Target, projects: Project[]): Pane | null {
  if (t.kind === "project" || t.kind === "room") {
    // a saved link names the project itself; Home's list is by goal, so both ids open it
    const p = projects.find((x) => x.id === t.id) ?? projects.find((x) => x.projectId === t.id);
    if (!p) return null;
    const whole: Pane = { key: "room." + p.id, kind: "room7", surface: "room", id: p.id, view: t.view, title: p.title, icon: "room", col: "conv", conv: true, project: p.id, target: { kind: "project", id: p.id, ...(t.view ? { view: t.view } : {}) } };
    /* beside a chat, as a thread is: the chat in front stays */
    return t.beside ? { ...whole, key: "room.b:" + p.id, col: "read", conv: false, beside: true, target: { ...whole.target, beside: true } } : whole;
  }
  if (t.kind === "chat") {
    if (!t.id) return null;
    const alone: Pane = { key: "room.c:" + t.id, kind: "room7", surface: "room", id: "c:" + t.id, title: t.title || "Chat", icon: "room", col: "conv", conv: true, ...(t.at ? { spot: { at: t.at, q: t.find ?? "" } } : {}), target: { kind: "chat", id: t.id, title: t.title } };
    /* beside the main chat it is one of the right side's windows, so the chat it came from stays */
    return t.beside ? { ...alone, key: "room.b:" + t.id, icon: "room", col: "read", conv: false, beside: true, target: { ...alone.target, beside: true } } : alone;
  }
  const tool = TOOLS[t.kind];
  const p = t.id ? projects.find((x) => x.id === t.id) : undefined;
  const base = tool ?? { title: cap(t.kind), icon: "proj", col: "full" as Col };
  const surface = tool?.surface ?? t.kind;
  if (!SCREENS.has(surface)) return null;
  /* "sys" names its view in the id (vault and settings say which part) */
  /* the record opened with nothing chosen is the whole record, not one task that does not exist */
  const view = t.kind === "sys" ? t.id : (t.view ?? (tool?.surface ? t.kind : t.kind === "ledger" && !t.id ? "ledger" : undefined));
  const scoped = t.kind === "work" || t.kind === "goal" || t.kind === "forum";
  return {
    key: t.kind + (t.id ? "." + t.id : ""),
    kind: t.kind,
    surface,
    id: t.id,
    view,
    title: t.kind === "settings" && t.id === "ai" ? "AI accounts" : (t.kind === "file" && t.title) || base.title,
    icon: base.icon,
    col: base.col,
    conv: false,
    project: scoped && p ? p.id : undefined,
    at: t.at,
    target: { kind: t.kind, id: t.id, view: t.view, ...(t.at ? { at: t.at } : {}) },
  };
}

/** A chat's Activity panel as a tab. Its address is the chat's own. */
export const activityPane = (room: Pane): Pane => ({ key: "activity." + room.key, kind: "activity", surface: "activity", of: room.key, title: "Activity", icon: "gauge", col: "read", conv: false, target: room.target });

/** What "More" needs to know of a window. */
export const moreWindow = (p: Pane): MoreWindow => ({ kind: p.kind, surface: p.surface, id: p.id });

const isRoom = (p: Pane): boolean => p.conv;
/* these are pages under Home's tab row when they are all that is on screen, and windows beside a chat */
const PAGES = new Set(["team", "forum", "files", "dashboard", "tasks"]);
export const isPage = (p: Pane): boolean => !p.conv && !p.beside && PAGES.has(p.kind);
/** The page on screen, when there is one. */
export const pageOn = (st: Stage): Pane | undefined => (st.panes.length === 1 && !st.soloBack && isPage(st.panes[0] as Pane) ? st.panes[0] : undefined);
const find = (list: Pane[], key: string): number => list.findIndex((p) => p.key === key);

/** Every window there is, on screen or not: their surfaces stay alive. */
export function allPanes(st: Stage): Pane[] {
  return [...new Set([...st.panes, ...st.tabs, ...st.shelf, ...Object.values(st.kept).flatMap((k) => k.tabs)])];
}

function setAside(st: Stage, p: Pane): void {
  st.shelf.unshift(p);
  while (st.shelf.length > 8) delete st.kept[(st.shelf.pop() as Pane).key];
}
/** A tab comes to the front of the right side. */
function front(st: Stage, p: Pane): void {
  delete p.fresh;
  st.panes = [st.panes[0] as Pane, p];
  st.last = p.key;
  st.focus = 1;
}
/** Another conversation takes the screen: the tabs of the one leaving wait for it. */
function turnTo(st: Stage, room: Pane): void {
  /* a page is left, not minimised */
  const old = pageOn(st) ? undefined : st.panes[0];
  if (old) {
    if (st.tabs.length) st.kept[old.key] = { tabs: st.tabs, front: st.panes[1]?.key ?? null };
    setAside(st, old);
  }
  const had = st.kept[room.key];
  delete st.kept[room.key];
  st.tabs = had?.tabs ?? [];
  const shown = st.tabs.find((p) => p.key === had?.front);
  st.panes = shown ? [room, shown] : [room];
  st.last = had?.front ?? null;
  st.focus = 0;
}
/** A window filled the stage: the one that went aside comes back before anything else is opened. */
function unsolo(st: Stage): void {
  const back = st.soloBack;
  st.soloBack = null;
  if (!back || st.panes.length !== 1 || !isRoom(back)) return;
  const at = find(st.shelf, back.key);
  if (at >= 0) st.shelf.splice(at, 1);
  st.panes = [back, st.panes[0] as Pane];
}

/** A tab of Home was pressed: what is on screen goes aside, so the page it names has the screen. */
export function clearForPage(st: Stage): void {
  const main = st.panes[0];
  if (!main || st.panes.every(isPage)) return;
  if (main.conv && st.tabs.length) st.kept[main.key] = { tabs: st.tabs, front: st.panes[1]?.key ?? null };
  for (const p of st.panes) if (p === main || (!main.conv && !isPage(p))) setAside(st, p);
  st.panes = [];
  st.tabs = [];
  st.soloBack = null;
  st.focus = null;
}

/** Open a window. Returns the index it ends up at in `panes`, or -1 when an agent opened it while the person was writing and it waits as a tab. */
export function openPane(st: Stage, neu: Pane, how: { agent?: boolean; from?: string; typing?: boolean } = {}): number {
  st.wallOver = false;
  unsolo(st);
  const at = find(st.panes, neu.key);
  if (at >= 0) {
    delete (st.panes[at] as Pane).fresh;
    st.focus = at;
    return at;
  }
  const sh = find(st.shelf, neu.key);
  const pane = st.tabs[find(st.tabs, neu.key)] ?? (sh >= 0 ? (st.shelf.splice(sh, 1)[0] as Pane) : neu);
  /* one page takes another's place */
  if (!how.agent && isPage(pane) && st.panes.length && st.panes.every(isPage)) {
    st.panes = [pane];
    st.tabs = [];
    st.focus = 0;
    return 0;
  }
  if (how.agent && pane === neu && !isRoom(pane)) pane.byAgent = how.from ?? st.panes[0]?.key;
  if (isRoom(pane)) {
    turnTo(st, pane);
    return 0;
  }
  if (!st.panes.length) {
    st.tabs = st.tabs.filter((p) => p !== pane);
    st.panes = [pane];
    st.focus = 0;
    return 0;
  }
  /* one thread beside at a time: the next one takes its place */
  if (pane.beside) st.tabs = st.tabs.filter((p) => !p.beside || p === pane);
  if (!st.tabs.includes(pane)) st.tabs.push(pane);
  /* what was asked for comes to the front; it never takes the screen from somebody who is writing */
  if (how.agent && how.typing && (st.panes.length > 1 || st.tabs.length > 1)) {
    pane.fresh = true;
    return -1;
  }
  front(st, pane);
  return 1;
}
/** A list's way back: the list's window and any older Files window go, so the Files opened next takes their place. */
export function backToFiles(st: Stage, from: string): void {
  const stays = (p: Pane): boolean => p.key !== from && p.kind !== "files";
  st.panes = st.panes.filter(stays);
  st.tabs = st.tabs.filter((p) => stays(p) && p !== st.panes[0]);
  st.shelf = st.shelf.filter(stays);
  st.focus = st.panes.length ? 0 : null;
}
/** Close one tab. Its neighbour comes to the front; with none left the chat has the whole width. */
export function closeTab(st: Stage, key: string): void {
  const at = find(st.tabs, key);
  if (at < 0) return;
  st.tabs.splice(at, 1);
  if (st.panes[1]?.key !== key) return;
  const next = st.tabs[Math.min(at, st.tabs.length - 1)];
  if (next) front(st, next);
  else {
    st.panes = st.panes.slice(0, 1);
    st.focus = 0;
  }
}
/** The id an agent names a window by: what it opens, or what kind of window it is when it opens nothing in particular. */
const nameOf = (p: Pane): string => p.target.id ?? p.kind;
const besideList = (st: Stage, chat: string): Pane[] => (st.panes[0]?.key === chat ? [...new Set([...st.tabs, ...st.panes.slice(1)])].filter((p) => p.kind !== "activity") : []);
/** What is open beside that chat, for its agent. */
export const besideChat = (st: Stage, chat: string): Beside[] =>
  besideList(st, chat)
    .slice(0, 12)
    .map((p) => ({ targetType: p.target.kind.slice(0, 24), targetId: nameOf(p).slice(0, 200), title: p.title.slice(0, 200), ...(p.byAgent === chat ? { byAgent: true } : {}) }));
/** Puts away what that chat's agent opened. True when it is no longer there, false when it is the person's own or the chat is not the one in front. */
export function closeBeside(st: Stage, chat: string, id: string): boolean {
  if (st.panes[0]?.key !== chat) return false;
  const p = besideList(st, chat).find((x) => nameOf(x) === id);
  if (!p) return true;
  if (p.byAgent !== chat) return false;
  if (st.tabs.includes(p)) closeTab(st, p.key);
  else closePane(st, st.panes.indexOf(p));
  return true;
}
/** Takes the window at `i` off the screen. When it is the chat's side of the screen, the tab beside it becomes the main window. */
function drop(st: Stage, i: number): void {
  st.panes.splice(i, 1);
  st.soloBack = null;
  const now = st.panes[0];
  st.tabs = now ? st.tabs.filter((p) => p !== now) : [];
  st.focus = st.panes.length ? Math.min(i, st.panes.length - 1) : null;
}
/** Close a window. With none left the wall shows. */
export function closePane(st: Stage, i: number): void {
  const p = st.panes[i];
  if (!p) return;
  if (i > 0 && st.tabs.includes(p)) return closeTab(st, p.key);
  drop(st, i);
  if (!st.panes.length) st.wallOver = false;
}
/** Set a window aside. The right side is only hidden: its tabs stay. */
export function shelvePane(st: Stage, i: number): void {
  const p = st.panes[i];
  if (!p) return;
  if (i > 0 && st.tabs.includes(p)) {
    st.panes = st.panes.slice(0, 1);
    st.focus = 0;
    return;
  }
  drop(st, i);
  setAside(st, p);
}
/** Hide the right side, or show it with the tab that was in front. */
export function toggleSide(st: Stage): void {
  if (st.panes.length > 1) return shelvePane(st, 1);
  const next = st.tabs.find((p) => p.key === st.last) ?? st.tabs.at(-1);
  if (st.panes.length && next) front(st, next);
}
/** Bring a set-aside window back. */
export function unshelve(st: Stage, j: number): void {
  const p = st.shelf[j];
  if (p) openPane(st, p);
}
/** One window fills the stage; the other goes aside. Called on the filled one, it puts the other back. */
export function fill(st: Stage, i: number): void {
  const p = st.panes[i];
  if (!p) return;
  if (st.soloBack && st.panes.length === 1) {
    const back = st.soloBack;
    const at = find(st.shelf, back.key);
    if (at >= 0) st.shelf.splice(at, 1);
    st.panes = !isRoom(p) && isRoom(back) ? [back, p] : [p, back];
    st.soloBack = null;
    st.focus = st.panes.indexOf(p);
    return;
  }
  if (st.panes.length < 2) return;
  const other = st.panes[1 - i] as Pane;
  if (!st.tabs.includes(other)) setAside(st, other);
  st.panes = [p];
  st.soloBack = other;
  st.focus = 0;
}
export const isSolo = (st: Stage): boolean => !!st.soloBack && st.panes.length === 1;
export function focusPane(st: Stage, i: number): void {
  if (st.panes[i]) st.focus = i;
}
/** The wall comes over the windows, or goes away again. With no window open the wall is simply showing. */
export function toggleWall(st: Stage, on?: boolean): void {
  st.wallOver = st.panes.length ? (on ?? !st.wallOver) : false;
}
/** Back and forward: a window that is not on screen comes in the place of the one being left. Beside a chat it is a tab; another chat takes the chat's place. */
export function swapIn(st: Stage, neu: Pane): void {
  const at = find(st.panes, neu.key);
  if (at >= 0) {
    st.focus = at;
    st.wallOver = false;
    return;
  }
  const main = st.panes[0];
  if (!main || isRoom(neu) || isRoom(main) || (st.focus ?? 0) > 0) {
    openPane(st, neu);
    return;
  }
  const sh = find(st.shelf, neu.key);
  const pane = st.tabs[find(st.tabs, neu.key)] ?? (sh >= 0 ? (st.shelf.splice(sh, 1)[0] as Pane) : neu);
  st.tabs = st.tabs.filter((p) => p !== pane);
  st.panes[0] = pane;
  if (!isPage(main)) setAside(st, main);
  st.soloBack = null;
  st.wallOver = false;
  st.focus = 0;
}
/** The window that holds the conversation, if one is open. */
export const roomPane = (st: Stage): Pane | undefined => st.panes.find(isRoom);
