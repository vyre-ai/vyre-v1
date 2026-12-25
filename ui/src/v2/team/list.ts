// Everyone: one sentence on top, the agents standing on their lines, then the people. Every string from data goes through esc().
import { esc } from "../esc.ts";
import { COLOURS, recipe } from "../faces/shapes.ts";
import type { FaceState } from "../faces/draw.ts";
import { face } from "./face.ts";
import type { Member, Waiting } from "./queries.ts";
import type { Everyone, Person } from "./model.ts";

export const stateOf = (status: string): FaceState =>
  status === "working" ? "working" : status === "awake" ? "idle" : "resting";
export const statusWord = (m: Member): string =>
  m.status === "paused" ? "Paused" : m.status === "working" ? "Working" : m.status === "awake" ? "Here" : "Resting";

/** A person has no drawn face: the first letters of their name. */
export const initials = (name: string, size: number): string => {
  const letters = name
    .split(/\s+/)
    .map((w) => w.charAt(0))
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return `<span class="pp" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px" aria-hidden="true">${esc(letters)}</span>`;
};

type Stand = "needs" | "working" | "resting";
const ORDER: Record<Stand, number> = { needs: 0, working: 1, resting: 2 };
const NEEDS: Record<string, string> = {
  approve: "Needs your yes",
  review: "Needs your yes",
  answer: "Needs your answer",
};
const NUMBERS = ["Nobody", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const counted = (n: number): string => NUMBERS[n] ?? String(n);

interface Standing {
  m: Member;
  stand: Stand;
  ask?: Waiting;
}

/** Who needs you comes first, then who is working, then who rests; agents of one team stay together inside each. */
const standing = (all: Everyone): Standing[] => {
  const teams = [...new Set(all.members.map((m) => m.team ?? ""))];
  return all.members
    .map((m): Standing => {
      const ask = all.asks?.find((a) => a.by === m.id);
      return { m, stand: ask ? "needs" : m.status === "working" ? "working" : "resting", ...(ask ? { ask } : {}) };
    })
    .sort((a, b) => ORDER[a.stand] - ORDER[b.stand] || teams.indexOf(a.m.team ?? "") - teams.indexOf(b.m.team ?? ""));
};

const sentence = (all: Everyone, agents: readonly Standing[]): string => {
  if (!agents.length) return "No agents yet.";
  const need = agents.filter((a) => a.stand === "needs");
  const busy = agents.filter((a) => a.stand === "working").length;
  const work = busy ? `${counted(busy)} ${busy === 1 ? "is" : "are"} working.` : "";
  const quiet = all.asks?.length === 0 ? "Nobody needs you." : "";
  const [first, then] = need.length
    ? [
        need.length === 1 ? `${need[0]!.m.name} needs you.` : `${counted(need.length)} need you.`,
        work || "Nobody is working.",
      ]
    : [work || "Everyone is resting.", quiet];
  return `${esc(first)}${then ? ` <span>${esc(then)}</span>` : ""}`;
};

/** What stands under the name: what waits, else what is being worked on, else the job. */
const line = (all: Everyone, { m, stand, ask }: Standing): string => {
  if (ask) return NEEDS[ask.kind ?? ""] ?? "Needs you";
  if (m.status === "paused") return "Paused";
  const doing =
    stand === "working" ? all.busy.find((c) => c.agents.includes(m.id) && c.title !== m.name)?.title : undefined;
  return doing || m.role || (m.outside ? "Joined from outside" : "");
};

const said: Record<Stand, string> = { needs: "Needs you", working: "Working", resting: "Resting" };

const agent = (all: Everyone, a: Standing): string => {
  const { m, stand } = a;
  const colour = COLOURS[recipe(m.face).colour]?.body ?? "var(--line)";
  const look: FaceState = stand === "needs" ? "needs" : stand === "working" ? "working" : "resting";
  const heard = m.status === "paused" || stand === "needs" ? "" : `<span class="sr">${said[stand]}</span>`;
  return `<button class="ag ${stand}" style="--c:${colour}" data-a="open" data-id="${esc(m.id)}"><span class="std">${face(m.face, 136, look)}</span><b title="${esc(m.name)}">${esc(m.name)}</b><span class="do">${esc(line(all, a))}</span>${heard}</button>`;
};

/** The place the next agent will stand. */
const EMPTY = `<svg viewBox="0 0 100 100" aria-hidden="true"><path class="seat" d="M14 88V54C14 32 30 20 50 20C70 20 86 32 86 54V88Z"/><path class="plus" d="M50 47v20M40 57h20"/></svg>`;
const fresh = `<button class="ag nu" data-a="new"><span class="std">${EMPTY}</span><b>New agent</b><span class="do">Say what you need done</span></button>`;

const person = (p: Person, me: string): string =>
  `<button data-a="person" data-id="${esc(p.id)}">${initials(p.name, 32)}<b title="${esc(p.name)}">${esc(p.id === me ? "You" : p.name)}</b>${p.suspended ? `<span class="nw">Suspended</span>` : ""}</button>`;

const automations = (autos: Everyone["autos"]): string => {
  const words = autos?.on
    ? `${autos.on}${autos.more ? " or more" : ""} ${autos.on === 1 && !autos.more ? "automation runs on its own" : "automations run on their own"}`
    : "See automations";
  return `<button class="au" data-a="autos">${words}</button>`;
};

export function listHtml(all: Everyone, gone: string): string {
  const agents = standing(all);
  const invite = all.admin
    ? `<button class="inv" data-a="invite" title="Invite a person or change their access"><span class="pp" aria-hidden="true">+</span><b>Invite</b></button>`
    : "";
  const left = gone ? `<p class="undo" role="status">${esc(gone)} left the team.</p>` : "";
  return `<div class="tl"><h1>${sentence(all, agents)}</h1><div class="gr agents">${agents.map((a) => agent(all, a)).join("")}${fresh}</div><div class="ppl">${all.people.map((p) => person(p, all.me)).join("")}${invite}${automations(all.autos)}</div>${left}</div>`;
}
