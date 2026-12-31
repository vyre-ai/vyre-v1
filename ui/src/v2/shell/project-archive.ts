// Archive on a project card of Home, "Archived, N" under the cards with Bring back, and Undo.
import type { App } from "./app.ts";
import { findProject } from "./find-project.ts";
import { notice } from "./ask.ts";
import type { Archived, Project } from "./types.ts";
import { esc, ic } from "./util.ts";

/** The button on a card: shown on hover and keyboard focus. */
export const projectArchiveButton = (p: Project): string =>
  p.projectId ? `<button class="ib x7-parch" data-act="project-archive" data-id="${esc(p.projectId)}" aria-label="Archive ${esc(p.title)}" title="Archive">${ic("archive")}</button>` : "";

/** The quiet line under the cards; pressed, the archived projects with "Bring back". Nothing when there are none. */
export function archivedProjectsHtml(rows: readonly Archived[], open: boolean): string {
  if (!rows.length) return "";
  const row = (p: Archived): string =>
    `<div class="x7-gone-r"><button class="x7-gone-n" data-act="project-open-archived" data-id="${esc(p.id)}">${esc(p.title)}</button><button class="x7-gone-b" data-act="project-back" data-k="${esc(p.id)}" aria-label="Bring back ${esc(p.title)}">Bring back</button></div>`;
  return `<section class="x7-gone"><button class="x7-gone-h" data-act="projects-archived" aria-expanded="${open}">Archived, ${rows.length}</button>${open ? rows.map(row).join("") : ""}</section>`;
}

/** Search still finds an archived project; its line says so. */
export const markArchived = <T extends { sub: string; open?: unknown }>(hits: T[], rows: readonly Archived[]): T[] =>
  hits.map((h) => {
    const to = h.open as { kind?: string; id?: string } | undefined;
    return to?.kind === "project" && rows.some((p) => p.id === to.id) ? { ...h, sub: "Archived project" } : h;
  });

/** Reads both lists again and draws. */
async function reread(app: App): Promise<void> {
  const { S } = app;
  const [cards, gone] = await Promise.all([app.get("shell.projects"), app.get("shell.projects.archived")]);
  S.raw = (cards as Project[] | null) ?? [];
  S.archived = (gone as Archived[] | null) ?? [];
  S.projects = S.raw.map((p) => ({ ...p, ask: S.asks.find((a) => a.project === p.id) ?? p.ask }));
  app.renderWall();
}

/** A refusal says why and leaves the card where it is. */
async function move(app: App, projectId: string, archived: boolean): Promise<void> {
  const why = await app.tell(archived ? "chatmenu.archiveProject" : "chatmenu.unarchiveProject", { projectId });
  if (why !== null) return notice(app, why);
  if (archived) notice(app, "Project archived.", { act: "project-back", k: projectId, label: "Undo" });
  else app.sg.querySelector(".x7-askn")?.remove();
  await reread(app);
}

export const projectArchive = (app: App): Record<string, (b: HTMLElement) => void> => ({
  "project-archive": (b) => void (b.dataset["id"] && move(app, b.dataset["id"], true)),
  "project-back": (b) => void (b.dataset["k"] && move(app, b.dataset["k"], false)),
  "project-open-archived": (b) => {
    const id = b.dataset["id"];
    if (id) void findProject(app, id).then((found) => found && app.go({ kind: "project", id }));
  },
  "projects-archived": () => {
    app.S.archivedOpen = !app.S.archivedOpen;
    app.renderWall();
  },
});
