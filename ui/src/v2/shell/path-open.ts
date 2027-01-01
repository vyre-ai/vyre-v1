// The breadcrumb's menu at work: what an arrow opens is read when it is pressed, and a row takes the person there.
import { setHtml } from "./dom.ts";
import { knownName } from "../faces/shapes.ts";
import type { App } from "./app.ts";
import type { Target } from "./stage.ts";
import { placesHere } from "./panels.ts";
import { pathRows, type RowFacts } from "./path-rows.ts";
import { pathListHtml, pathMenuHtml } from "./path-menu.ts";

const facts = (app: App, chats: RowFacts["chats"], working: RowFacts["working"], theirs?: RowFacts["theirs"]): RowFacts => {
  const { S } = app;
  const front = S.stage.focus != null ? S.stage.panes[S.stage.focus] : undefined;
  return {
    projects: S.projects,
    chats,
    working,
    theirs,
    asks: S.asks,
    visited: app.nav.list.flatMap((e) => (e.key ? [e.key] : [])),
    places: placesHere(),
    at: front ? { project: front.project, chat: front.chatMain ? undefined : front.view ?? (front.target.kind === "chat" ? front.id : undefined) } : undefined,
  };
};

/** Press an arrow: its menu opens under it; press it again and it closes. */
export async function openPath(app: App, b: HTMLElement): Promise<void> {
  const { S } = app;
  const key = b.dataset["id"] ?? "";
  const open = typeof S.menu === "object" && S.menu !== null && "path" in S.menu && S.menu.path.key === key;
  const at = b.getBoundingClientRect(), base = app.sg.getBoundingClientRect();
  const pane = [...app.live.values()].find((l) => l.article.contains(b))?.pane;
  const mine = key.startsWith("with:") && pane?.withAgent?.main ? pane : undefined;
  app.closeLayers();
  if (open) return app.renderLayers();
  /* the places and projects are already here; a list of chats is read now */
  const chats = key !== "root";
  const menu = { key, x: at.left - base.left, y: at.bottom - base.top + 6, q: "", rows: chats ? null : pathRows(key, facts(app, [], [])), ...(mine ? { options: String(mine.key) } : {}) };
  S.menu = { path: menu };
  app.renderLayers();
  if (!chats) return;
  if (key.startsWith("with:")) {
    const theirs = await app.get("shell.agent_threads", { agentId: key.slice(5) }).catch(() => null);
    if (typeof S.menu !== "object" || S.menu === null || !("path" in S.menu) || S.menu.path !== menu) return;
    menu.rows = pathRows(key, facts(app, [], [], theirs ?? undefined));
    return app.renderLayers();
  }
  const [list, working] = await Promise.all([app.get("shell.chats").catch(() => null), app.get("shell.working").catch(() => null)]);
  if (typeof S.menu !== "object" || S.menu === null || !("path" in S.menu) || S.menu.path !== menu) return;
  const all = [...(list ?? [])];
  const p = key.startsWith("in:") ? S.projects.find((x) => x.id === key.slice(3)) : undefined;
  if (p) {
    /* a person may be let into a project's chat without being a member of it: the project's own list has it */
    const inside = (await app.get("shell.inside", { project: p.id, projectId: p.projectId }).catch(() => null)) ?? [];
    if (typeof S.menu !== "object" || S.menu === null || !("path" in S.menu) || S.menu.path !== menu) return;
    for (const c of inside) if (!all.some((x) => x.id === c.id)) all.push({ ...c, title: c.title || (knownName(c.agents[0] ?? "") ?? "New chat") });
  }
  menu.rows = pathRows(key, facts(app, all, working ?? []));
  app.renderLayers();
}

/** The project's main chat: the name of a project on a path that goes further leads back to it. */
export async function pathHome(app: App, id: string): Promise<void> {
  const p = app.S.projects.find((x) => x.id === id);
  const list = (await app.get("shell.chats").catch(() => null)) ?? [];
  const main = list.find((c) => c.mainOf !== undefined && (c.projectId === id || c.projectId === p?.projectId));
  app.go({ kind: "project", id, ...(main ? { view: main.id } : {}) });
}

/** The chat that replies hang under. */
export async function pathChat(app: App, id: string): Promise<void> {
  const list = (await app.get("shell.chats").catch(() => null)) ?? [];
  const mainOf = list.find((c) => c.id === id)?.mainOf;
  app.go({ kind: "chat", id, ...(mainOf ? { mainOf } : {}) });
}

/** The row pressed, as somewhere to go. null: the menu is gone. */
export function pathPick(app: App, n: number): Target | null {
  const { S } = app;
  if (typeof S.menu !== "object" || S.menu === null || !("path" in S.menu)) return null;
  const row = S.menu.path.rows?.[n];
  if (!row) return null;
  app.closeLayers();
  app.renderLayers();
  return { kind: row.kind, ...(row.id ? { id: row.id } : {}), ...(row.view ? { view: row.view } : {}) };
}

/** Draws the menu over the windows. A redraw (something came in) keeps what was typed and where the keyboard was. */
export function drawPath(app: App): void {
  const { S, sg } = app;
  const had = sg.querySelector<HTMLElement>(".x7-pathm");
  const at = had?.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
  const atFilter = at?.matches(".x7-pathq") === true;
  const atRow = at?.dataset["act"] === "path-go" ? at.dataset["id"] : undefined;
  const reading = had?.querySelector(".x7-pathl .x7-pnone") != null;
  had?.remove();
  const m = typeof S.menu === "object" && S.menu !== null && "path" in S.menu ? S.menu.path : null;
  for (const a of Array.from(app.root.querySelectorAll(".x7-arrow"))) a.setAttribute("aria-expanded", String(a.getAttribute("data-id") === m?.key));
  if (!m) return;
  sg.insertAdjacentHTML("beforeend", pathMenuHtml(m)); // standard-ok: pathMenuHtml escapes every value from data with esc()
  const menu = sg.querySelector<HTMLElement>(".x7-pathm")!;
  menu.style.left = Math.max(8, Math.min(m.x, sg.clientWidth - menu.offsetWidth - 8)) + "px";
  const first = () => menu.querySelector<HTMLElement>(".x7-pathq, [aria-current=true], [role=menuitem]");
  if (atFilter) menu.querySelector<HTMLInputElement>(".x7-pathq")?.focus();
  else if (atRow !== undefined) menu.querySelector<HTMLElement>(`[data-act="path-go"][data-id="${Number(atRow)}"]`)?.focus();
  else if (!had || at || reading) first()?.focus();
}

/** Typing narrows the rows; the box itself stays as it is. */
export function typePath(app: App, q: string): void {
  const { S } = app;
  if (typeof S.menu !== "object" || S.menu === null || !("path" in S.menu)) return;
  S.menu.path.q = q;
  const list = app.sg.querySelector(".x7-pathm .x7-pathl");
  if (list) setHtml(list, pathListHtml(S.menu.path));
}

/** Arrows move through the rows, Enter in the box takes the first one. */
export function keyPath(e: KeyboardEvent): void {
  const t = e.target as HTMLElement;
  const menu = t.closest(".x7-pathm");
  if (!menu) return;
  const rows = Array.from(menu.querySelectorAll<HTMLElement>("[role=menuitem]"));
  if (e.key === "Enter" && t.matches(".x7-pathq")) {
    e.preventDefault();
    return rows[0]?.click();
  }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  const all = [...Array.from(menu.querySelectorAll<HTMLElement>(".x7-pathq")), ...rows];
  all[(all.indexOf(t) + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
}
