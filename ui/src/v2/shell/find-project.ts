// A link or a search result may name a project by its own id, or one with no goal: neither is in the list Home is drawn from. Ask the project itself before saying it is not there.
import type { App } from "./app.ts";
import type { Target } from "./stage.ts";
import type { Project } from "./types.ts";

export const NOT_HERE = "That project was not found, or it is not shared with you.";

/** True for a project target the list cannot open. */
export const unlisted = (t: Target, projects: Project[]): boolean =>
  (t.kind === "project" || t.kind === "room") && !!t.id && !projects.some((p) => p.id === t.id || p.projectId === t.id);

/** The projects a window may be opened from: Home\x27s own, and those found by asking for one. */
export const known = (app: App): Project[] => [...app.S.projects, ...app.found];

/** A project known by its name before Home has read it: one just asked for, or just made. */
export function remember(app: App, id: string, name: string): void {
  app.found = [...app.found.filter((p) => p.id !== id), { id, projectId: id, short: name, title: name, team: [], num: "", of: "", trend: "", line: "", paused: false, spent: 0, running: 0 }];
}

/** Read one project by its id and remember it. False when there is no such project for this person. */
export async function findProject(app: App, id: string): Promise<boolean> {
  const r = await app.get("shell.record", { projectId: id }).catch(() => null);
  if (!r?.name) return false;
  remember(app, id, r.name);
  return true;
}
