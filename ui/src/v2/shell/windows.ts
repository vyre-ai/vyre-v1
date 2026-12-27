// Markup for windows: the head of a tool window, the pill of a conversation. Pure functions; every value from data goes through esc().
import type { Pane, Stage } from "./stage.ts";
import { isSolo } from "./stage.ts";
import type { Project } from "./types.ts";
import { esc, ic, stackHtml } from "./util.ts";

export interface HeadOpts {
  i: number;
  stage: Stage;
  project?: Project | undefined;
  /** This window has lines behind "More". */
  more?: boolean | undefined;
}
const btn = (act: string, i: number, icon: string, label: string, extra = ""): string =>
  `<button class="ib${extra ? " " + extra : ""}" data-act="${act}" data-id="${i}" aria-label="${esc(label)}" title="${esc(label)}">${ic(icon)}</button>`;

/** The one head of a window: icon, title, state; at the right icons only (expand, minimise, close). A conversation keeps its pill instead of a title. */
export function headHtml(p: Pane, o: HeadOpts): string {
  const solo = isSolo(o.stage);
  const two = o.stage.panes.length > 1;
  const fs = two || solo ? btn("fill", o.i, solo ? "shrink" : "grow", solo ? "Bring the others back" : "Fill the window", "x7-fs").replace(/title="([^"]*)"/, `title="$1 (F)"`) : "";
  const work = p.conv && p.project ? btn("work", o.i, "monitor", "Browser and terminal", "x7-wk") : "";
  const forum = p.conv && p.project && !two ? `<button class="ib" data-act="open-tool" data-k="forum" data-p="${esc(p.project)}" aria-label="Forum" title="Forum">${ic("forum")}</button>` : "";
  const title = p.conv
    ? ""
    : `<span class="sg-ic x7-ic">${ic(p.icon)}</span><div class="sg-pt"><b dir="auto">${esc(p.title)}</b>${p.state ? `<span>${esc(p.state)}</span>` : ""}</div>`;
  return `<div class="sg-ph" data-act="focus" data-id="${o.i}">${title}<span class="sp"></span>${forum}${work}${fs}${o.more ? btn("more", o.i, "more", "More", "x7-mb") : ""}${btn("shelve", o.i, "minus", "Minimise")}${btn("close", o.i, "close", "Close")}</div>`;
}

/** The pill of a conversation window: faces, the name, then what is true of it (its number and trend). Pressing it opens Overview. */
export function capHtml(p: Project): string {
  const shown = p.team.slice(0, 3);
  const more = p.team.length - shown.length;
  const said = p.num ? `${p.num} ${p.of}` : (p.word ?? "");
  const spark = p.traj && p.traj.length > 1 ? sparkHtml(p.traj) : "";
  return `<span class="x7-capslot"><button class="x7-cap vg" data-act="overview" data-id="${esc(p.id)}" aria-label="${esc(p.title)}" title="${esc(p.title)}, ${esc(said)}">${stackHtml(shown, 20)}${more > 0 ? `<span class="x7-capmore">+${more}</span>` : ""}<span class="x7-capx"><span class="x7-capnm"><b dir="auto">${esc(p.title)}</b></span><span class="x7-capn">${esc(said)}</span><span class="x7-capt">${esc(p.trend)}</span>${spark ? `<span class="x7-caps">${spark}</span>` : ""}</span>${ic("down")}</button></span>`;
}
/** The top of a chat that is not a project: after the logo, who it is with and what it is about, as a path. */
export function chatCapHtml(p: Pane, i = 0): string {
  const who = p.withAgent;
  const sep = '<span class="x7-sep" aria-hidden="true">\u203a</span>';
  const agent = who ? `${sep}<button class="x7-crumb" data-act="crumb-agent" data-id="${esc(who.id)}" title="Open ${esc(who.name)}"><bdi>${esc(who.name)}</bdi></button>` : "";
  // a chat that has no topic of its own yet is only the agent
  if (who && (p.title === who.name || p.title === "New chat")) return `<span class="x7-capslot"><span class="x7-path">${agent}</span></span>`;
  const name = `<span class="x7-capx"><span class="x7-capnm"><b dir="auto">${esc(p.title)}</b></span></span>`;
  // a topic this person may change is a button; to anyone else it is plain text
  const topic = p.renamable
    ? `<button class="x7-cap x7-retitle" data-act="retitle" data-id="${i}" aria-label="${esc(p.title)}" title="Rename">${name}</button>`
    : `<span class="x7-cap" role="img" aria-label="${esc(p.title)}">${name}</span>`;
  return `<span class="x7-capslot"><span class="x7-path">${agent}${sep}${topic}</span></span>`;
}
function sparkHtml(v: number[]): string {
  const W = 44, H = 16, lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = v.map((q, i) => `${(1 + (i / (v.length - 1)) * (W - 2)).toFixed(1)},${(2 + (1 - (q - lo) / span) * (H - 4)).toFixed(1)}`).join(" ");
  return `<svg class="x7-capsp" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><polyline points="${pts}"/></svg>`;
}
