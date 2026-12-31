// One card per computer: what it is, how full it is, and who works on it.
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import { drawing, kindOf } from "./draw.ts";
import type { Alert, Machine, One, Who } from "./queries.ts";

const GB = 2 ** 30;
const WEEK = 7 * 86_400_000;
const FACES = 3;

export const nameOf = (m: Machine): string => m.nickname || m.name;
/** Not connected for a week, or never seen: left out of the charts and not asked what it runs. */
export const isOld = (m: Machine, now: number): boolean => !m.online && (m.lastSeenAt === undefined || now - m.lastSeenAt > WEEK);
/** Goes into the one closed line instead of having a card: a person's computer as soon as it is not connected, a server only after a week. */
export const isFolded = (m: Machine, now: number): boolean => !m.online && (m.kind === "computer" || isOld(m, now));

export interface Seen {
  one: One | undefined;
  who: Who[];
  alerts: Alert[];
}

const gb = (bytes: number): number => Math.round(bytes / GB);
const meter = (label: string, pct: number, said: string, low: boolean): string =>
  `<span class="cm-meter${low ? " low" : ""}"><span>${label}</span><i data-pct="${Math.round(Math.max(0, Math.min(100, pct)))}"><b></b></i><em>${esc(said)}</em></span>`;

/** Only what the computer reported: a reading that is missing has no meter. */
function meters(m: Machine, seen: Seen): string {
  if (!m.online) return `<span class="cm-quiet">Not connected.</span>`;
  if (m.restricted) {
    const owner = seen.who.find((w) => w.id === m.ownerId)?.name;
    return `<span class="cm-quiet">Only ${esc(owner ?? "its owner")} sees how busy it is.</span>`;
  }
  const l = m.load;
  if (!l) return `<span class="cm-quiet">No report yet.</span>`;
  const low = (kind: string): boolean => seen.alerts.some((a) => a.machineId === m.machineId && a.kind === kind);
  return (
    meter("Processor", l.cpuPct, `${Math.round(l.cpuPct)}%${m.cores ? ` of ${m.cores} cores` : ""}`, false) +
    (m.memBytes ? meter("Memory", (l.memUsedBytes / m.memBytes) * 100, `${gb(l.memUsedBytes)} of ${gb(m.memBytes)} GB`, low("memory_pressure")) : "") +
    (m.diskBytes ? meter("Disk", 100 - (l.diskFreeBytes / m.diskBytes) * 100, `${gb(l.diskFreeBytes)} GB free`, low("disk_low")) : "")
  );
}

/** The agents working here, at most three faces and then a number. */
function crew(m: Machine, seen: Seen): string {
  if (!m.online) return "";
  if (!seen.one) return "";
  const here = [...new Set(seen.one.work.flatMap((w) => (w.kind === "turn" && w.agentId ? [w.agentId] : [])))];
  const faces = here
    .slice(0, FACES)
    .map((a) => `<span class="v2-faces" title="${esc(seen.who.find((x) => x.id === a)?.name ?? "")}">${faceSvg(a, 24, "working")}</span>`)
    .join("");
  const more = here.length > FACES ? `<span class="cm-more">+${here.length - FACES}</span>` : "";
  return `<span class="cm-crew">${faces}${more}<span class="cm-count">${here.length ? `${here.length} working here` : "Nothing running here"}</span></span>`;
}

export function cardHtml(m: Machine, seen: Seen, chosen: string | null): string {
  const id = esc(m.machineId);
  const sub = m.kind === "space" ? "This Space's server" : m.kind === "server" ? "Server" : kindOf(m) === "mac" ? "Mac" : "Computer";
  return `<button class="cm-pc${m.online ? "" : " off"}${chosen && chosen !== m.machineId ? " pale" : ""}" data-pc="${id}" data-k="pc:${id}" aria-pressed="${chosen === m.machineId}"><span class="cm-head"><span class="cm-pic">${drawing(kindOf(m))}</span><span><b>${esc(nameOf(m))}</b><small>${sub}</small></span></span>${meters(m, seen)}${crew(m, seen)}</button>`;
}
