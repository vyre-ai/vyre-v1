// Who is working now: the agents\x27 faces above the list, and one short line. Resting faces are asleep.
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import { stateOf } from "../team/list.ts";
import type { AgentNow, Doing } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";

const SHOWN = 8;
const SHOWN_JOBS = 3;
const WORD = { working: "working", idle: "here", resting: "resting" } as const;
const ORDER = { working: 0, idle: 1, resting: 2 } as const;
type State = keyof typeof WORD;

const stateNow = (a: AgentNow): State => stateOf(a.status) as State;

function line(working: AgentNow[]): string {
  if (!working.length) return "";
  if (working.length > 2) return `${working.length} agents are working`;
  return `${working.map((a) => a.name).join(" and ")} ${working.length === 1 ? "is" : "are"} working`;
}

export function nowHtml(agents: readonly AgentNow[]): string {
  const sorted = [...agents].sort((a, b) => ORDER[stateNow(a)] - ORDER[stateNow(b)]);
  const faces = sorted.slice(0, SHOWN).map((a) => {
    const label = `${esc(a.name)}, ${WORD[stateNow(a)]}`;
    return `<button data-id="${esc(a.id)}" aria-label="${label}" title="${label}"><span class="v2-faces" style="width:32px;height:32px">${faceSvg(a.id, 32, stateNow(a))}</span></button>`;
  });
  const rest = sorted.length - faces.length;
  return `${faces.join("")}${rest > 0 ? `<span class="f-more">+${rest}</span>` : ""}<span class="f-doing">${esc(line(sorted.filter((a) => stateNow(a) === "working")))}</span>`;
}

/** One line for each working agent: the job it is on. A few only; the faces above already say who else works. */
export function jobsHtml(agents: readonly AgentNow[], doing: readonly Doing[]): string {
  const lines = agents.filter((a) => stateNow(a) === "working").flatMap((a) => {
    const job = doing.find((d) => d.agentId === a.id);
    return job ? [`<button class="f-job" data-job="${esc(job.taskId)}"><b>${esc(a.name)}</b> ${esc(job.title)}</button>`] : [];
  });
  return lines.slice(0, SHOWN_JOBS).join("");
}

export interface NowRow {
  /** wrote: in a project, the only agents shown are the ones who wrote in it */
  draw(listed: boolean, wrote: ReadonlySet<string> | null): void;
  stop(): void;
}

/** open: told which agents this person may open, each time the list is read */
export function createNow(el: HTMLElement, jobs: HTMLElement, ctx: () => SurfaceCtx, open: (ids: ReadonlySet<string>) => void): NowRow {
  let agents: AgentNow[] = [];
  let doing: Doing[] = [];
  let last: [boolean, ReadonlySet<string> | null] = [false, null];
  let drawn = "";
  let named = "";
  const draw: NowRow["draw"] = (listed, wrote) => {
    last = [listed, wrote];
    const shown = listed ? agents.filter((a) => !wrote || wrote.has(a.id)) : [];
    // a job carries no project here, so a project's Forum shows the faces only
    const html = shown.length ? nowHtml(shown) : "";
    const list = wrote ? "" : jobsHtml(shown, doing);
    jobs.hidden = !list;
    if (list !== named) jobs.innerHTML = named = list; // standard-ok: jobsHtml puts every value through esc()
    el.hidden = !html;
    // the same row is left standing, so a turning ring does not start over
    if (html !== drawn) el.innerHTML = drawn = html; // standard-ok: nowHtml puts every value through esc()
  };
  const click = (e: Event): void => {
    const id = (e.target as HTMLElement).closest<HTMLElement>("button[data-id]")?.dataset["id"];
    if (id) ctx().onOpen({ kind: "agent", id, title: agents.find((a) => a.id === id)?.name ?? "" });
  };
  const take = (answer: unknown): void => {
    agents = (answer as AgentNow[] | null) ?? [];
    draw(...last);
    open(new Set(agents.map((a) => a.id)));
  };
  const openJob = (e: Event): void => {
    const job = (e.target as HTMLElement).closest<HTMLElement>("button[data-job]")?.dataset["job"];
    if (job) ctx().onOpen({ kind: "task", id: job });
  };
  const takeJobs = (answer: unknown): void => {
    doing = (answer as Doing[] | null) ?? [];
    draw(...last);
  };
  el.addEventListener("click", click);
  jobs.addEventListener("click", openJob);
  void ctx().data.get("forum.doing", {}).then(takeJobs, () => takeJobs(null));
  const offJobs = ctx().data.watch("forum.doing", {}, takeJobs);
  // no row when the list cannot be read: the posts are what the person came for
  void ctx().data.get("forum.agents", {}).then(take, () => take(null));
  const off = ctx().data.watch("forum.agents", {}, take);
  return {
    draw,
    stop() {
      off();
      offJobs();
      jobs.removeEventListener("click", openJob);
      el.removeEventListener("click", click);
    },
  };
}
