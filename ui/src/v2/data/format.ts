// Pure helpers of the data surface: icons, dates, numbers and faces. No state, no data.
import { whoName } from "../../../../lib/who.ts";
import { esc } from "../esc.ts";

export const E = esc;

export const P = (d: string, w = 1.6): string =>
  `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const CHEV = P('<path d="M6 4l4 4-4 4"/>');
export const UP = P('<path d="M8 13V3M3.5 7.5L8 3l4.5 4.5"/>', 1.8);
export const ARR = P('<path d="M8 3v10M3.5 8.5L8 13l4.5-4.5"/>', 1.8);
export const SEARCH = P('<circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2L13.5 13.5"/>');
export const TICK = P('<path d="M3.5 8.5l3 3 6-7"/>', 2);
export const XI = P('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>', 1.6);
export const CK = P('<path d="M4 8.5l3 3 5-6"/>', 2);
export const PLUS = P('<path d="M8 3.5v9M3.5 8h9"/>', 1.7);
export const LINKI = P(
  '<path d="M6.5 9.5l3-3M5 8l-1.2 1.2a2.5 2.5 0 003.5 3.5L8.5 11.5M11 8l1.2-1.2a2.5 2.5 0 00-3.5-3.5L7.5 4.5"/>',
);
export const BACK = P('<path d="M10 4L6 8l4 4"/>', 1.8);
export const HMENU = P('<path d="M4.5 6.5L8 10l3.5-3.5"/>', 1.6);

export const PEOPLE: Record<string, string> = { jordan: "#B0684B", priya: "#5F7F66", sam: "#7D7466" };
export const NAMES: Record<string, string> = {
  jordan: "Jordan",
  priya: "Priya",
  sam: "Sam",
  mira: "Mira",
  sage: "Sage",
  otto: "Otto",
  rook: "Rook",
};

/** The host may supply a face renderer (the shell's shared faces); without one a plain letter mark and an empty face are drawn. */
interface FacesApi {
  person?(k: string, o: { size: number }): string;
  face?(k: string, o: { size: number; state: string }): string;
  scan?(el: Element): void;
}
const faces = (): FacesApi | undefined => (globalThis as { VyFaces?: FacesApi }).VyFaces;

export const face = (k: string, s = 22, state = "resting"): string => {
  const f = faces();
  if (PEOPLE[k]) {
    if (f?.person) return f.person(k, { size: s });
    const letter = whoName(k, NAMES[k]).slice(0, 1);
    return `<span class="dt-marble" style="--s:${s}px;--c:${PEOPLE[k]}">${E(letter)}</span>`;
  }
  const inner = f?.face ? f.face(k, { size: s, state }) : "";
  return `<span class="vf" data-agent="${E(k)}" data-size="${s}" data-state="${state}" style="--s:${s}px">${inner}</span>`;
};
export const scan = (el: Element): void => {
  faces()?.scan?.(el);
};

export const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MIDNIGHT = /T00:00(:00(\.0+)?)?Z$/;
/** The day a moment falls on where the reader is. A day without a time, also one kept as midnight, is that day everywhere. */
export const dayOf = (v: string | number): string => {
  if (typeof v === "string" && (!v.includes("T") || MIDNIGHT.test(v))) return v.slice(0, 10);
  const d = new Date(v);
  const two = (n: number): string => String(n).padStart(2, "0");
  return Number.isNaN(d.getTime()) ? String(v) : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};
const utc = (iso: string): number => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
export const dnum = (at: string): number => utc(dayOf(at));
export const addDays = (iso: string, n: number): string => new Date((dnum(iso) + n) * 864e5).toISOString().slice(0, 10);
/** A day in words. The year is left out when it is this one (`today`). */
export const fdate = (at: string, today = "2026"): string => {
  const iso = dayOf(at);
  // an empty cell stays empty, and something that is not a day is shown as it was written
  if (!/^\d{4}-\d\d-\d\d/.test(iso)) return at === "undefined" ? "" : at;
  return `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}${iso.slice(0, 4) === today.slice(0, 4) ? "" : " " + iso.slice(0, 4)}`;
};
export const dow = (iso: string): number => new Date(dnum(iso) * 864e5).getUTCDay();
export const fday = (iso: string): string => `${WD[dow(iso)]} ${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
export const money = (n: number | string): string => "$" + Number(n).toLocaleString("en-US");
export const nf = (n: number | string): string => Number(n).toLocaleString("en-US");

/** Said when the server refuses a press: nothing was done, and no screen says it was. */
export const CANT = "That can not be done here yet.";
