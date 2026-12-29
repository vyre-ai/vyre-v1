// The first project, started from the Home checklist: a name is all it takes. Home's cards are goals, so the person is taken into the new project.
import type { SurfaceData } from "../surface.ts";
import { esc } from "./util.ts";

/** The name field while it is showing. Null: not asked for. */
export interface Naming {
  name: string;
  busy: boolean;
  error: string;
  /** Other people are in this space, so who can open the files is said before the project is made. */
  shared?: boolean;
}

const NEW_FILES = "Everyone in the company will be able to open its files. You can limit that inside the project.";

export function namingHtml(n: Naming): string {
  return `<p class="x7-firsth x7-newp"><input class="x7-newname" aria-label="Project name" placeholder="Project name" maxlength="120" autocomplete="off" value="${esc(n.name)}">`
    + `<button class="x7-next" data-act="ck-start"${n.busy ? " disabled" : ""}>${n.busy ? "Starting" : "Start project"}</button>`
    + `<button class="w" data-act="ck-cancel">Cancel</button></p>${n.error ? `<p class="x7-firsth" role="alert">${esc(n.error)}</p>` : ""}`
    + (n.shared ? `<p class="x7-firsth">${NEW_FILES}</p>` : "");
}

/** A project that was just made. It opens by its own id; its fields are saved by the id of its record, which is another one. */
export interface MadeProject {
  projectId: string;
  recordId: string;
}

export async function startProject(data: Pick<SurfaceData, "act">, name: string, key: string): Promise<MadeProject> {
  const title = name.trim();
  if (!title) throw Object.assign(new Error("no name"), { sentence: "Give the project a name." });
  const made = (await data.act("shell.project.start", { name: title, key })) as Partial<MadeProject> | null;
  return { projectId: made?.projectId ?? "", recordId: made?.recordId ?? "" };
}
