// The window model: what is open, what is set aside, what has the focus. Pure functions on one plain object, so the rules are tested without a browser.
// Rules (COMPONENTS 0, kernel L50): two windows at most; opening a conversation leaves it alone; opening anything else goes beside the conversation
// (or beside the window in front); whatever does not fit is set aside (minimised), never closed for the person; either side can fill the stage and be put back.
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
  /** The project a window belongs to. */
  project?: string | undefined;
  /** The chat in this window may be renamed by pressing its title; `shown` is which chat said so. */
  renamable?: boolean | undefined;
  shown?: string | undefined;
  /** The agent this chat is with, as its room says; its name stands before the topic at the top. */
  withAgent?: { id: string; name: string } | undefined;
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
  /** What opens it again (history uses this when the window was closed). */
  target: Target;
}
export interface Stage {
  panes: Pane[];
  shelf: Pane[];
  focus: number | null;
  /** When a window fills the stage, the one that went aside to make room (put back by "bring the others back"). */
  soloBack: Pane | null;
  /** The wall is over the windows. */
  wallOver: boolean;
  /** The chosen widths of a two-up, by window key. */
  grow: Record<string, number>;
}
export const newStage = (): Stage => ({ panes: [], shelf: [], focus: null, soloBack: null, wallOver: false, grow: {} });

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
  tasks: { title: "Tasks", icon: "check", col: "read" },
  calendar: { title: "Calendar", icon: "clock", col: "full" },
  files: { title: "Files", icon: "folder", col: "list" },
  file: { title: "File", icon: "doc", col: "read", surface: "view" },
  team: { title: "Team", icon: "people", col: "list" },
  ai: { title: "AI accounts", icon: "gauge", col: "read", surface: "settings" },
  computers: { title: "Compute Manager", icon: "monitor", col: "full" },
  skills: { title: "Skills and connectors", icon: "plug", col: "list", surface: "library" },
  customize: { title: "Customize", icon: "opts", col: "read", surface: "settings" },
  apps: { title: "Apps", icon: "apps", col: "full", surface: "app" },
  sys: { title: "Settings", icon: "gear", col: "read", surface: "settings" },
};
/** Every screen there is (registry.ts, which the shell cannot import: it brings the stylesheets). The stage test keeps the two the same. */
export const SCREENS = new Set(["forum", "shell", "room", "library", "files", "data", "run", "make", "grow", "work", "view", "goal", "chrome", "learn", "vault", "ledger", "mail", "huddle", "phone", "app", "team", "autos", "settings", "start", "dashboard", "tv", "kits", "tasks", "calendar", "welcome", "computers"]);
/** Every kind of window there is: the tools above, and every screen that needs no entry there. */
export const WINDOW_KINDS: readonly string[] = [...new Set([...Object.keys(TOOLS), ...SCREENS])];
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The window a target opens, or null when it names a project that does not exist or a thing that has no screen. */
export function paneFor(t: Target, projects: Project[]): Pane | null {
  if (t.kind === "project" || t.kind === "room") {
    // a saved link names the project itself; Home's list is by goal, so both ids open it
    const p = projects.find((x) => x.id === t.id) ?? projects.find((x) => x.projectId === t.id);
    if (!p) return null;
    return { key: "room." + p.id, kind: "room7", surface: "room", id: p.id, view: t.view, title: p.title, icon: "room", col: "conv", conv: true, project: p.id, target: { kind: "project", id: p.id, ...(t.view ? { view: t.view } : {}) } };
  }
  if (t.kind === "chat") {
    if (!t.id) return null;
    return { key: "room.c:" + t.id, kind: "room7", surface: "room", id: "c:" + t.id, title: t.title || "Chat", icon: "room", col: "conv", conv: true, ...(t.at ? { spot: { at: t.at, q: t.find ?? "" } } : {}), target: { kind: "chat", id: t.id, title: t.title } };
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
    title: t.kind === "settings" && t.id === "ai" ? "AI accounts" : base.title,
    icon: base.icon,
    col: base.col,
    conv: false,
    project: scoped && p ? p.id : undefined,
    at: t.at,
    target: { kind: t.kind, id: t.id, view: t.view, ...(t.at ? { at: t.at } : {}) },
  };
}

/** What "More" needs to know of a window. */
export const moreWindow = (p: Pane): MoreWindow => ({ kind: p.kind, surface: p.surface, id: p.id });

const isRoom = (p: Pane): boolean => p.conv;
const find = (list: Pane[], key: string): number => list.findIndex((p) => p.key === key);

/** Open a window. Returns the index it ends up at. */
export function openPane(st: Stage, neu: Pane): number {
  st.wallOver = false;
  st.soloBack = null;
  const at = find(st.panes, neu.key);
  if (at >= 0) {
    st.focus = at;
    return at;
  }
  const sh = find(st.shelf, neu.key);
  const pane = sh >= 0 ? (st.shelf.splice(sh, 1)[0] as Pane) : neu;
  let keep: Pane[];
  if (isRoom(pane)) keep = [pane];
  else {
    const main = st.panes.find((p) => isRoom(p)) ?? st.panes[st.focus ?? 0] ?? st.panes[0];
    keep = main ? [main, pane] : [pane];
  }
  for (const p of st.panes.filter((q) => !keep.includes(q)).reverse()) st.shelf.unshift(p);
  st.panes = keep;
  while (st.shelf.length > 8) st.shelf.pop();
  st.focus = keep.indexOf(pane);
  return st.focus;
}
/** A list's way back: the list's window and any older Files window go, so the Files opened next takes their place. */
export function backToFiles(st: Stage, from: string): void {
  const stays = (p: Pane): boolean => p.key !== from && p.kind !== "files";
  st.panes = st.panes.filter(stays);
  st.shelf = st.shelf.filter(stays);
  st.focus = st.panes.length ? 0 : null;
}
/** Close a window. With none left the wall shows. */
export function closePane(st: Stage, i: number): void {
  if (!st.panes[i]) return;
  st.panes.splice(i, 1);
  st.soloBack = null;
  st.focus = st.panes.length ? Math.min(i, st.panes.length - 1) : null;
  if (!st.panes.length) st.wallOver = false;
}
/** Set a window aside. */
export function shelvePane(st: Stage, i: number): void {
  const p = st.panes[i];
  if (!p) return;
  st.panes.splice(i, 1);
  st.shelf.unshift(p);
  st.soloBack = null;
  st.focus = st.panes.length ? Math.min(i, st.panes.length - 1) : null;
}
/** Bring a set-aside window back, in place of the one in front when there are two. */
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
    st.panes = i === 0 && !isRoom(p) && isRoom(back) ? [back, p] : [p, back];
    st.soloBack = null;
    st.focus = st.panes.indexOf(p);
    return;
  }
  if (st.panes.length < 2) return;
  const other = st.panes[1 - i] as Pane;
  st.shelf.unshift(other);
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
/** Back and forward: a window that is not on screen comes in the place of the one being left, and that one is set aside. */
export function swapIn(st: Stage, neu: Pane): void {
  const at = find(st.panes, neu.key);
  if (at >= 0) {
    st.focus = at;
    st.wallOver = false;
    return;
  }
  if (!st.panes.length) {
    openPane(st, neu);
    return;
  }
  const sh = find(st.shelf, neu.key);
  const pane = sh >= 0 ? (st.shelf.splice(sh, 1)[0] as Pane) : neu;
  const i = Math.min(st.focus ?? 0, st.panes.length - 1);
  const old = st.panes[i] as Pane;
  st.panes[i] = pane;
  st.shelf.unshift(old);
  while (st.shelf.length > 8) st.shelf.pop();
  st.soloBack = null;
  st.wallOver = false;
  st.focus = i;
}
/** The window that holds the conversation, if one is open. */
export const roomPane = (st: Stage): Pane | undefined => st.panes.find(isRoom);
