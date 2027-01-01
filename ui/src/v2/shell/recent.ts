// The last three talks above the box on Home: one row each, pressed to go back into it. Typing puts them away.
import { knownName } from "../faces/shapes.ts";
import { archiveButton } from "./chat-archive.ts";
import { namedChats } from "./chat-list.ts";
import type { ChatRow } from "./chat-list.ts";
import { dayOf } from "./old-work.ts";
import { esc, faceHtml, personHtml, personOf } from "./util.ts";

const ROWS = 3;

export interface Recent {
  chats: readonly ChatRow[];
  people: Readonly<Record<string, string>>;
}

/** A project and its goal each have a chat, often under one name: then the goal's own is left out, so no two rows look the same. */
function withoutTwins(chats: readonly ChatRow[]): ChatRow[] {
  const projects = new Set(chats.filter((c) => c.mainOf && !c.archived).map((c) => c.title));
  return chats.filter((c) => !c.goalId || !projects.has(c.title));
}

export function recentHtml(recent: Recent, typed: string, now: number): string {
  if (typed.trim()) return "";
  return namedChats(withoutTwins(recent.chats), recent.people, "")
    .slice(0, ROWS)
    .map((c) => {
      const row = recent.chats.find((r) => r.id === c.id);
      const agent = row?.agents[0];
      const person = recent.people[row?.people[0] ?? ""] ?? "";
      const who = agent ? (knownName(agent) ?? "") : "";
      return `<div class="x7-rw"><button data-act="recent-open" data-id="${esc(c.id)}" data-t="${esc(c.title)}"${c.mainOf ? ` data-p="${esc(c.mainOf)}"` : ""}>${agent ? faceHtml({ id: agent, name: who }, 20) : person ? personHtml(personOf(person, person), 20) : "<i></i>"}<b>${esc(c.title)}</b><span>${esc(c.title === who || c.title.split(", ").includes(who) ? "" : who)}</span><em>${esc(dayOf(c.at, now))}</em></button>${c.channel ? "" : archiveButton(c.id, "x7-rx")}</div>`;
    })
    .join("");
}
