// What a 2.0 window does not do yet: one "More" menu per window, each line opening the old page for that job (older.ts).
import type { Older, OlderId } from "./older.ts";
import { esc } from "./shell/util.ts";

export interface Job {
  id: OlderId | `go:${string}` | `here:${string}`;
  label: string;
}

export interface MoreWindow {
  kind: string;
  surface: string;
  id?: string | undefined;
}

const job = (id: Job["id"], label: string): Job => ({ id, label });

const AUTOMATIONS = [job("automations-all", "Change steps or retry a run"), job("go:forms", "Forms")];
const SETTINGS = [job("numbers", "Phone numbers"), job("go:settings:team", "Requests for access"), job("go:settings:spend", "Money spent")];

const BY_KIND: Record<string, (id: string | undefined) => Job[]> = {
  mail: () => [
    job("here:mail-new", "Write a new mail"),
    job("dial", "Call a number"),
    job("go:calendar", "Open the calendar"),
  ],
  file: (id) => (id ? [job(`file:${id}`, "Edit the file")] : []),
  data: () => [job("record-types", "Add or rename columns"), job("go:add-project", "Start a project")],
  autos: () => AUTOMATIONS,
  run: () => AUTOMATIONS,
  running: () => AUTOMATIONS,
  loop: (id) => (id ? [job(`automation:${id}`, "Change steps or retry a run")] : AUTOMATIONS),
  vault: () => [job("go:learn:apps", "Connect an app")],
  team: () => [job("go:settings:team", "Roles and invites"), job("go:settings:audit", "See what was done")],
  settings: () => SETTINGS,
  ai: () => SETTINGS,
  customize: () => SETTINGS,
  sys: () => SETTINGS,
  apps: () => [job("go:forms", "Forms"), job("forms", "Form design, bookings and answers"), job("sites", "Websites"), job("templates", "Templates")],
};

export function jobsFor(w: MoreWindow): Job[] {
  if (w.surface !== "room") return BY_KIND[w.kind]?.(w.id) ?? [];
  // a chat or project window has no "More": the chat's own menu is the one menu (chatmenu/)
  return [];
}

/** The 2.0 window a line opens ("kind" or "kind:view"), or null when it still opens an old page. */
export const newPlace = (id: string): string | null => (id.startsWith("go:") ? id.slice(3) : null);
/** What a line does for this person. The host's `older` is absent on sample data, where no line shows. */
const does = (id: Job["id"], older: Older | undefined): ReturnType<Older> | undefined => (newPlace(id) === null && !id.startsWith("here:") ? older?.(id as OlderId) : older && (() => {}));

/** "Edit the file" on a file of words is the file page's own Edit, in the window it was pressed in. False when that page has none: the old page opens. */
export function editedHere(root: Element, key: string | undefined, id: string): boolean {
  if (!id.startsWith("file:") && !id.startsWith("here:")) return false;
  const pane = Array.from(root.querySelectorAll(".sg-pane") as ArrayLike<HTMLElement>).find((p) => p.dataset["key"] === key);
  // the window does it itself: it is told which line was pressed
  if (id.startsWith("here:")) {
    pane?.querySelector(".v2-mail")?.dispatchEvent(new Event(id.slice(5)));
    return true;
  }
  const open = pane?.querySelector<HTMLElement>("[data-edit]");
  const edit = pane?.querySelector<HTMLElement>("[data-a=editask]");
  if (open) open.focus();
  else edit?.click();
  return Boolean(open ?? edit);
}

/** Has this person anything behind "More" in this window? */
export const hasMore = (w: MoreWindow, older: Older | undefined): boolean =>
  jobsFor(w).some((j) => {
    const to = does(j.id, older);
    return typeof to === "function" || to === "computer";
  });

export function moreHtml(w: MoreWindow, older: Older | undefined, x: number, y: number): string {
  let computer = false;
  const rows = jobsFor(w).map((j) => {
    const to = does(j.id, older);
    if (to === "computer") computer = true;
    return typeof to === "function" ? `<button data-act="more-job" data-k="${esc(j.id)}" role="menuitem">${esc(j.label)}</button>` : "";
  });
  const rest = computer ? `<p class="x7-moreoff">There is more to do on a computer.</p>` : "";
  return `<div class="sg-menu x7-more" role="menu" aria-label="More" style="left:${Math.round(x)}px;top:${Math.round(y)}px;right:auto">${rows.join("")}${rest}</div>`;
}
