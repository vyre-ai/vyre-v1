// What runs now: the answers being written, each with its chat, and apart from them the shared pages.
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import { nameOf } from "./cards.ts";
import type { Machine, Who, Work } from "./queries.ts";

export interface Row {
  m: Machine;
  w: Work;
}

const lasted = (min: number): string => (min < 1 ? "just started" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`);
// without a chat to open, it is not this person's yes that is waited for
const time = (w: Work): string => (w.waiting ? (w.threadId ? "Waits for you" : "Waits for a yes") : lasted(w.minutes));

function job({ m, w }: Row, who: Who[], stopping: ReadonlySet<string>): string {
  const agent = who.find((x) => x.id === w.agentId)?.name ?? "";
  const face = w.agentId ? `<span class="v2-faces" title="${esc(agent)}">${faceSvg(w.agentId, 32, "working")}</span>` : "<span></span>";
  const inside = `${face}<span class="cm-what"><b>${esc(w.threadId ? (w.title ?? "A chat") : "In a private chat")}</b><small>${esc(agent)}</small></span><span class="cm-where">${esc(nameOf(m))}</span><span class="cm-time">${time(w)}</span>`;
  if (!w.threadId) return `<div class="cm-job"><div class="cm-go-off">${inside}</div></div>`;
  const id = esc(w.threadId);
  const stop = w.agentId
    ? `<button class="cm-stop" data-thread="${id}" data-agent="${esc(w.agentId)}" data-k="stop:${id}:${esc(w.agentId)}" aria-label="Stop"${stopping.has(w.threadId) ? " disabled" : ""}><i></i></button>`
    : "";
  return `<div class="cm-job"><button class="cm-go" data-thread="${id}" data-title="${esc(w.title ?? "")}" data-k="go:${id}:${esc(w.agentId ?? "")}">${inside}</button>${stop}</div>`;
}

const page = ({ m, w }: Row): string =>
  // the machines module words a site as "Serving <name>"
  `<div class="cm-page"><b>${esc(w.title ?? w.what.replace(/^Serving /, ""))}</b><span class="cm-where">${esc(nameOf(m))}</span></div>`;

/** `quiet` is the one sentence for when no answer is being written. */
export function nowHtml(rows: Row[], who: Who[], stopping: ReadonlySet<string>, quiet: string): string {
  const jobs = rows.filter((r) => r.w.kind === "turn");
  const pages = rows.filter((r) => r.w.kind === "site");
  return (
    (jobs.length ? `<h2>Working now</h2><div class="cm-jobs">${jobs.map((r) => job(r, who, stopping)).join("")}</div>` : quiet) +
    (pages.length ? `<h2>Shared pages</h2><div class="cm-pages">${pages.map(page).join("")}</div>` : "")
  );
}
