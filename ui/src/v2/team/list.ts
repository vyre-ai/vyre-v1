// Everyone: one sentence on top, a card for each agent, then the people. Every string from data goes through esc().
import { deviceZone, dayWord, localInput } from "../../../../lib/zones.ts";
import { esc } from "../esc.ts";
import type { FaceState } from "../faces/draw.ts";
import { face } from "./face.ts";
import type { Member, Waiting } from "./queries.ts";
import type { Everyone, Person } from "./model.ts";

export const stateOf = (status: string): FaceState => (status === "working" ? "working" : status === "awake" ? "idle" : "resting");
export const statusWord = (m: Member): string => (m.status === "paused" ? "Paused" : m.status === "working" ? "Working" : m.status === "awake" ? "Here" : "Resting");

/** A person has no drawn face: the first letters of their name. */
export const initials = (name: string, size: number): string => {
  const letters = name.split(/\s+/).map((w) => w.charAt(0)).join("").slice(0, 2).toUpperCase().replace(/^II$/, "I");
  return `<span class="pp" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px" aria-hidden="true">${esc(letters)}</span>`;
};

type Stand = "needs" | "working" | "resting";
const ORDER: Record<Stand, number> = { needs: 0, working: 1, resting: 2 };
const NUMBERS = ["Nobody", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const counted = (n: number): string => NUMBERS[n] ?? String(n);
/** One or two are named, more are counted. */
const who = (some: readonly Standing[]): string => (some.length > 2 ? counted(some.length) : some.map((a) => a.m.name).join(" and "));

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
  const busy = agents.filter((a) => a.stand === "working");
  const work = busy.length ? `${who(busy)} ${busy.length === 1 ? "is" : "are"} working.` : "";
  const quiet = all.asks?.length === 0 ? "Nobody needs you." : "";
  const [first, then] = need.length
    ? [need.length === 1 ? `${who(need)} needs you.` : `${who(need)} wait for you.`, work || "Nobody is working."]
    : [work || "Everyone is resting.", quiet];
  return `${esc(first)}${then ? ` <span>${esc(then)}</span>` : ""}`;
};

/** The state under the job: what waits, else what is being worked on, else how it is. */
const state = (all: Everyone, { m, stand }: Standing): string => {
  if (stand === "needs") return "Waiting for you";
  if (m.status === "paused") return "Paused";
  if (stand === "working") return all.busy.find((c) => c.agents.includes(m.id) && c.title !== m.name)?.title || "Working";
  if (m.outside) return "Joined from outside";
  return statusWord(m);
};

const agent = (all: Everyone, a: Standing): string => {
  const { m, stand } = a;
  const look: FaceState = stand === "needs" ? "needs" : stand === "working" ? "working" : "resting";
  return `<button class="ag ${stand}" data-a="open" data-id="${esc(m.id)}">${face(m.face, 84, look)}<span class="tx"><b title="${esc(m.name)}">${esc(m.name)}</b>${m.role ? `<span class="ro">${esc(m.role)}</span>` : ""}<span class="do">${esc(state(all, a))}</span></span></button>`;
};

/** The place the next agent will stand. */
const fresh = `<button class="ag nu" data-a="new"><span class="seat" aria-hidden="true">+</span><span class="tx"><b>New agent</b><span class="ro">Say what you need done. Or bring one you already use.</span></span></button>`;

/** "Here", or since when not: the time on this device's clock, with the day when it was not today. Nothing when not read. */
export function around(p: Person, now: number): string {
  const seen = p.presence;
  if (!seen) return "";
  if (seen.state === "online") return "Here";
  if (seen.lastSeenAt === undefined) return "Away";
  const zone = deviceZone();
  const at = Math.min(seen.lastSeenAt, now);
  const word = dayWord(at, now, zone);
  const day = word === "Today" ? "" : `${word === "Yesterday" ? "yesterday" : word} `;
  return `Away since ${day}${localInput(at, zone).slice(11, 16)}`;
}

const person = (p: Person, me: string, now: number): string =>
  `<button data-a="person" data-id="${esc(p.id)}">${initials(p.name, 40)}<span class="tx"><b title="${esc(p.name)}">${esc(p.id === me ? `${p.name}, you` : p.name)}</b>${p.suspended ? `<span class="nw">Suspended</span>` : around(p, now) ? `<span class="nw">${esc(around(p, now))}</span>` : ""}</span></button>`;

export function listHtml(all: Everyone, gone: string, now: number): string {
  const agents = standing(all);
  const invite = all.admin ? `<button class="inv" data-a="invite" title="Invite a person or change their access"><span class="pp" aria-hidden="true">+</span><b>Invite</b></button>` : "";
  const left = gone ? `<p class="undo" role="status">${esc(gone)} left the team.</p>` : "";
  return `<div class="tl"><div class="hd"><h1>${sentence(all, agents)}</h1><button class="au" data-a="autos">See automations</button></div><div class="gr agents">${agents.map((a) => agent(all, a)).join("")}${fresh}</div><div class="ppl">${all.people.map((p) => person(p, all.me, now)).join("")}${invite}</div>${left}</div>`;
}
