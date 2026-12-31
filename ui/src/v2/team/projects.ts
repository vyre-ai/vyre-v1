// The projects an agent works in, on its page, and adding it to one more. Every string from data goes through esc().
import { esc } from "../esc.ts";
import type { LiveMaps } from "../provider/types.ts";
import type { SurfaceData } from "../surface.ts";
import type { CapMap } from "../../../../generated/types.ts";
import type { Named } from "./queries.ts";

/** access.reach answers for at most this many things in one call. */
const REACH_MAX = 200;

/** The projects this person may add the agent to: null while they are read, "failed" when they could not be. */
export type Free = Named[] | "failed" | null;

/** A list this long gets a box to type a project name in (the Share window does the same). */
const FIND_FROM = 9;

/** Shows only the projects whose name has what was typed, and says when none does. */
export function findProject(box: HTMLInputElement): void {
  const q = box.value.trim().toLowerCase();
  const all = Array.from(box.parentElement?.querySelectorAll<HTMLElement>('[data-a="project-add"]') ?? []);
  for (const b of all) b.hidden = !(b.textContent ?? "").toLowerCase().includes(q);
  const none = box.parentElement?.querySelector<HTMLElement>(".none");
  if (none) none.hidden = all.some((b) => !b.hidden);
}

export async function readFree(data: SurfaceData, id: string): Promise<Free> {
  const got = await data.get("team.free_projects", { id }).catch(() => null); // standard-ok: said in the list itself, with Try again
  return (got as { projects?: Named[] } | null)?.projects ?? "failed";
}

/** The line on About. `open`: the list to add it to is shown. An agent in projects this person can not see is not told apart from one in none. */
export function projectsLine(name: string, projects: readonly Named[] | null, may: boolean, open: boolean, free: Free): string {
  if (!projects) return "";
  const names = projects.map((p) => `<button class="w" data-a="project" data-id="${esc(p.id)}" data-title="${esc(p.name)}">${esc(p.name)}</button>`).join(", ");
  const add = may ? `<button class="lk sm" data-a="edit" data-k="project" aria-expanded="${open}">${projects.length ? "Add to another" : "Add to a project"}</button>` : "";
  if (!names && !add) return "";
  const line = `<p>${names ? `Works in ${names} ` : ""}${add}</p>`;
  return may && open ? `${line}<div class="mods" role="group" aria-label="Projects">${list(name, free)}</div>` : line;
}

function list(name: string, free: Free): string {
  if (free === "failed") return `<p class="bd">The projects could not be read. <button class="lk" data-a="edit" data-k="project">Try again</button></p>`;
  if (!free) return `<p class="bd">Looking for projects.</p>`;
  if (!free.length) return `<p class="bd">There is no other project you can add <bdi>${esc(name)}</bdi> to.</p>`;
  const all = free.map((p) => `<button data-a="project-add" data-id="${esc(p.id)}">${esc(p.name)}</button>`).join("");
  if (free.length < FIND_FROM) return all;
  return `<input class="find" placeholder="Find a project" aria-label="Find a project" autocomplete="off">${all}<p class="bd none" hidden>No project has that name.</p>`;
}

const agentOf = (i: unknown): string => (i as { id: string }).id;
const inOf = (a: unknown): Named[] => (a as CapMap["projects.roles_of"]["out"]).roles.filter((r) => !r.archived).map((r) => ({ id: r.projectId, name: r.title }));

export const projectMaps: LiveMaps = {
  get: {
    "team.in_projects": { cap: "projects.roles_of", input: (i) => ({ personId: agentOf(i) }), out: (a) => ({ projects: inOf(a) }) },
    // read again when the list opens: adding an agent that is already there would change its role
    "team.free_projects": {
      cap: "projects.roles_of",
      input: (i) => ({ personId: agentOf(i) }),
      out: async (a, _input, _also, call) => {
        const has = new Set((a as CapMap["projects.roles_of"]["out"]).roles.map((r) => r.projectId));
        const all: Named[] = [];
        let cursor: string | undefined;
        do {
          const page = (await call!("projects.list", { limit: REACH_MAX, ...(cursor ? { cursor } : {}) })) as CapMap["projects.list"]["out"];
          all.push(...page.projects.map((p) => ({ id: p.projectId, name: p.title })));
          cursor = page.next;
        } while (cursor);
        const asked = all.filter((p) => !has.has(p.id));
        const mine = new Set<string>();
        for (let at = 0; at < asked.length; at += REACH_MAX) {
          const items = asked.slice(at, at + REACH_MAX).map((p) => ({ type: "project" as const, id: p.id }));
          const reach = (await call!("access.reach", { items })) as CapMap["access.reach"]["out"];
          for (const r of reach.items) if (r.level === "manage") mine.add(r.id);
        }
        return { projects: asked.filter((p) => mine.has(p.id)).sort((x, y) => x.name.localeCompare(y.name)) };
      },
    },
  },
  act: {
    "team.project_add": {
      cap: "projects.members.set",
      input: (i) => ({ projectId: (i as { project: string }).project, principal: agentOf(i), role: "member", idempotencyKey: crypto.randomUUID() }),
      out: () => ({ ok: true }),
    },
  },
};
