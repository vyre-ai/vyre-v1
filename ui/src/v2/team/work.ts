// What an agent did: the jobs it finished and what it wrote in the Forum. Read when the tab is opened; each half can fail alone.
import { shape } from "../shape.ts";
import { esc } from "../esc.ts";
import type { SurfaceData } from "../surface.ts";
import type { Did, Job, Jobs } from "./queries.ts";
import { ago } from "../ago.ts";

// few at first, so that the Forum half is seen too
const FIRST = 5;
const STEP = 20;

export interface Work {
  jobs: Jobs | null;
  posts: Did | null;
  /** how many finished jobs are shown */
  shown: number;
  jobsFailed: boolean;
  postsFailed: boolean;
  names: Record<string, string>;
}

export const noWork = (): Work => ({ jobs: null, posts: null, shown: FIRST, jobsFailed: false, postsFailed: false, names: {} });

/** Reads one half, or its next part, into `w`. */
export async function readJobs(data: SurfaceData, id: string, w: Work, more = false): Promise<void> {
  w.jobsFailed = false;
  const have = w.jobs;
  if (more) w.shown += STEP;
  if (more && have && (w.shown <= have.jobs.length || !have.next)) return;
  try {
    const got = (await data.get("team.jobs", { id, ...(more && have?.next ? { cursor: have.next } : {}) })) as Jobs | null;
    if (!got) throw new Error("no jobs");
    const jobs = [...(more && have ? have.jobs : []), ...got.jobs].sort((a, b) => b.at - a.at);
    w.jobs = { ...got, jobs };
  } catch {
    w.jobsFailed = true; // said on the page, with Try again
    if (more) w.shown -= STEP;
  }
}
export async function readPosts(data: SurfaceData, id: string, w: Work, more = false): Promise<void> {
  w.postsFailed = false;
  const have = w.posts;
  try {
    const [got, places] = await Promise.all([
      data.get("team.did", { id, ...(more && have?.next ? { cursor: have.next } : {}) }) as Promise<Did | null>,
      data.get("team.projects", {}).catch(() => null) as Promise<{ names?: Record<string, string> } | null>, // standard-ok: a post without its project's name still shows
    ]);
    if (!got) throw new Error("no posts");
    w.names = places?.names ?? w.names;
    w.posts = { ...got, did: [...(more && have ? have.did : []), ...got.did] };
  } catch {
    w.postsFailed = true; // said on the page, with Try again
  }
}

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;
const and = (parts: string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`);

/** The numbers as one sentence. What is nought, or could not be read, is left out. */
export function sums(name: string, w: Work): string {
  const p = w.posts;
  const wrote = p ? [p.posts ? many(p.posts, "post", "posts") : "", p.answers ? many(p.answers, "answer", "answers") : ""].filter(Boolean) : [];
  const done = w.jobs?.total ?? 0;
  const parts = [done ? `finished ${many(done, "job", "jobs")}` : "", wrote.length ? `wrote ${and(wrote)}` : "", p?.thanks ? `was thanked ${p.thanks === 1 ? "once" : `${p.thanks} times`}` : ""].filter(Boolean);
  return parts.length ? `${name} ${and(parts)}.` : "";
}

const again = (what: string, k: string): string => `<p class="bd" role="alert">${what} could not be read. <button class="lk" data-a="work-again" data-k="${k}">Try again</button></p>`;
const older = (k: string): string => `<button class="lk sm mo" data-a="work-more" data-k="${k}">Show more</button>`;
const row = (a: string, id: string, title: string, line: string, place: string, at: number, now: number): string =>
  `<button class="thr" data-a="${a}" data-id="${esc(id)}" data-title="${esc(title)}"><span class="tx2"><b>${esc(title)}</b><span>${esc(line)}</span></span><span class="rd">${esc(place)}</span><time>${esc(ago(at, now, { short: true }))}</time></button>`;

/** A job opens the chat it was done in. One without a chat has nothing to open, so it is no button. */
const job = (j: Job, now: number): string =>
  j.thread ? row("chat", j.thread, j.title, j.line, "", j.at, now) : `<div class="thr still"><span class="tx2"><b>${esc(j.title)}</b><span>${esc(j.line)}</span></span><span class="rd"></span><time>${esc(ago(j.at, now, { short: true }))}</time></div>`;

function post(p: Did["did"][number], names: Record<string, string>, now: number): string {
  const place = p.place === "me" ? "Only you" : p.place === "everyone" ? "Everyone" : p.place === "topic" ? (p.topic ?? "A topic") : (names[p.projectId ?? ""] ?? "A project");
  const thanks = p.thanks ? `, thanked ${p.thanks === 1 ? "once" : `${p.thanks} times`}` : "";
  return row("post", p.id, p.text, `${p.answer ? "Answer" : "Post"}${thanks}`, place, p.at, now);
}

export function workHtml(name: string, w: Work, now: number): string {
  const waits = (!w.jobs && !w.jobsFailed) || (!w.posts && !w.postsFailed);
  const jobs = w.jobs?.jobs ?? [];
  const posts = w.posts?.did ?? [];
  if (waits && !jobs.length && !posts.length) return shape("rows", 3);
  if (!waits && !w.jobsFailed && !w.postsFailed && !jobs.length && !posts.length) return `<p class="bd">${esc(name)} has not finished a job or written in the Forum yet.</p>`;
  const moreJobs = jobs.length > w.shown || !!w.jobs?.next;
  const part = (head: string, rows: string, more: boolean, bad: string, k: string): string =>
    rows || bad ? `<div class="ths"><p class="bt">${head}</p>${rows}${bad || (more ? older(k) : "")}</div>` : "";
  const said = waits ? "" : sums(name, w);
  return (
    (said ? `<p class="s1 sums">${esc(said)}</p>` : "") +
    part("Jobs done", jobs.slice(0, w.shown).map((j) => job(j, now)).join(""), moreJobs, w.jobsFailed ? again("The jobs", "jobs") : "", "jobs") +
    part("In the Forum", posts.map((p) => post(p, w.names, now)).join(""), !!w.posts?.next, w.postsFailed ? again("The Forum", "posts") : "", "posts")
  );
}
