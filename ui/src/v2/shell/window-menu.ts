// The small menu under the count of set-aside windows: one row a window (open ones first), each to open or close. Pure markup; every value from data goes through esc().
import { knownName } from "../faces/shapes.ts";
import type { ChatRow } from "./chat-list.ts";
import type { Pane, Stage } from "./stage.ts";
import type { Ask, Project } from "./types.ts";
import { esc, faceHtml, ic } from "./util.ts";

export interface WindowFacts {
  asks: readonly Ask[];
  projects: readonly Project[];
  chats: readonly ChatRow[];
  /** The chats an agent is working in right now. */
  working: readonly string[];
}

/** How a window stands, only from what is known: nothing is said when neither is true. */
function standingOf(p: Pane, f: WindowFacts): string {
  if (!p.conv) return p.state ?? "";
  const chat = p.project ? undefined : p.id?.replace(/^c:/, "");
  const ids = [p.project, f.projects.find((x) => x.id === p.project)?.projectId].filter(Boolean);
  if (f.asks.some((a) => (chat ? (a.chat ?? a.readIn?.threadId) === chat : ids.includes(a.project)))) return "Needs you";
  const theirs = chat ? [chat] : f.chats.filter((c) => c.projectId !== undefined && ids.includes(c.projectId)).map((c) => c.id);
  return theirs.some((id) => f.working.includes(id)) ? "Working" : "";
}

/** The agent's face on a conversation that has one, else the window's icon. */
function markOf(p: Pane, f: WindowFacts): string {
  if (p.conv && p.project) {
    const lead = f.projects.find((x) => x.id === p.project)?.team[0];
    if (lead) return faceHtml(lead, 20);
  }
  const agent = p.conv && !p.project ? f.chats.find((c) => "c:" + c.id === p.id)?.agents[0] : undefined;
  if (agent) return faceHtml({ id: agent, name: knownName(agent) ?? "" }, 20);
  return ic(p.icon);
}

export function windowsHtml(st: Stage, f: WindowFacts): string {
  const row = (p: Pane, i: number, go: string, shut: string): string => {
    const how = standingOf(p, f);
    return `<div class="x7-wr" role="none"><button class="x7-wgo" role="menuitem" data-act="${go}" data-id="${i}"><span class="x7-wm" aria-hidden="true">${markOf(p, f)}</span><span class="x7-wn" dir="auto">${esc(p.title)}</span>${how ? `<span class="x7-ws${how === "Needs you" ? " am" : ""}">${esc(how)}</span>` : ""}</button><button class="ib x7-wx" role="menuitem" data-act="${shut}" data-id="${i}" aria-label="Close ${esc(p.title)}" title="Close ${esc(p.title)}">${ic("close")}</button></div>`;
  };
  const group = (name: string, rows: string[]): string => (rows.length ? `<div class="x7-wh">${name}</div>${rows.join("")}` : "");
  return `<div class="sg-menu x7-winm" role="menu" aria-label="Windows">${group("Open", st.panes.map((p, i) => row(p, i, "ov-go", "ov-shut")))}${group("Minimized", st.shelf.map((p, i) => row(p, i, "ov-un", "ov-x")))}</div>`;
}
