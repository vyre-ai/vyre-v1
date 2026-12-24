// Everyone: a card for each agent, the New agent card, then the people. Every string from data goes through esc().
import { esc } from "../esc.ts";
import { face } from "./face.ts";
import type { FaceState } from "../faces/draw.ts";
import type { Member } from "./queries.ts";
import type { Everyone, Person } from "./model.ts";

export const stateOf = (status: string): FaceState => (status === "working" ? "working" : status === "awake" ? "idle" : "resting");
export const statusWord = (m: Member): string => (m.status === "paused" ? "Paused" : m.status === "working" ? "Working" : m.status === "awake" ? "Here" : "Resting");

const PLUS = `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;

/** A person has no drawn face: the first letters of their name. */
export const initials = (name: string, size: number): string => {
  const letters = name.split(/\s+/).map((w) => w.charAt(0)).join("").slice(0, 2).toUpperCase();
  return `<span class="pp" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.38)}px" aria-hidden="true">${esc(letters)}</span>`;
};

const card = (m: Member): string => {
  const note = m.outside ? `Joined from outside, ${statusWord(m).toLowerCase()}` : statusWord(m);
  const about = [m.role, m.team].filter((x, i) => x && (i === 0 || !m.role.includes(x!))).join(", ");
  return `<button class="ag" data-a="open" data-id="${esc(m.id)}">${face(m.face, 84, stateOf(m.status))}<span class="tx"><b>${esc(m.name)}</b><span class="do">${esc(about)}</span><span class="nw">${esc(note)}</span></span></button>`;
};

const person = (p: Person, me: string): string =>
  `<button data-a="person" data-id="${esc(p.id)}">${initials(p.name, 40)}<span><b>${esc(p.id === me ? `${p.name}, you` : p.name)}</b>${p.suspended ? "<span>Suspended</span>" : ""}</span></button>`;

/** Agents of one team sit together, in the order the teams first appear. */
export const byTeam = (members: readonly Member[]): Member[] => {
  const order = [...new Set(members.map((m) => m.team ?? ""))];
  return [...members].sort((a, b) => order.indexOf(a.team ?? "") - order.indexOf(b.team ?? ""));
};

export function listHtml(all: Everyone, gone: string): string {
  const fresh = `<button class="ag nu" data-a="new"><span class="hole">${PLUS}</span><span class="tx"><b>New agent</b><span class="do">Say what you need done. Or bring one you already use.</span></span></button>`;
  const people = all.people.length ? `<div class="ppl">${all.people.map((p) => person(p, all.me)).join("")}</div>` : "";
  const invite = !all.admin ? "" : `<p class="undo"><button class="lk" data-a="invite">Invite a person or change their access</button></p>`;
  const left = gone ? `<p class="undo" role="status">${esc(gone)} left the team.</p>` : "";
  return `<div class="tl"><p class="see"><button class="lk0" data-a="autos">See automations</button></p><div class="gr">${byTeam(all.members).map(card).join("")}${fresh}</div>${people}${invite}${left}</div>`;
}
