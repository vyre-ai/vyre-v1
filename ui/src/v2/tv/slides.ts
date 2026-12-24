// One slide as it is drawn on the screen: its words, its colour and its name. Every word from data goes through esc().
import { deviceZone, partsIn } from "../../../../lib/zones.ts";
import { esc } from "../esc.ts";
import { figure, title } from "../dashboard/model.ts";
import { faceSvg } from "../faces/draw.ts";
import { COLOURS, recipe } from "../faces/shapes.ts";
import type { Fields, Slide } from "./queries.ts";

/** The time now, and the company's day as the server said it. */
export interface When {
  now: number;
  today: string;
}

const WORD = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const NUMBER_COLOURS = ["coral", "sky", "moss", "tangerine"];
const KIND_COLOUR = { clock: "lagoon", countdown: "berry", text: "honey" } as const;

// The screen on the wall shows the time where it hangs: the zone of the computer that draws it.
const two = (n: number): string => String(n).padStart(2, "0");
export const clock = (now: number): string => {
  const p = partsIn(now, deviceZone());
  return `${two(p.hour)}:${two(p.minute)}`;
};
export const longDay = (now: number): string => {
  const p = partsIn(now, deviceZone());
  return `${DAYS[p.dow] ?? ""} ${p.day} ${MONTHS[p.month - 1] ?? ""}`;
};
const shortDay = (day: string): string => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ""}`;
const lower = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

const numberName = (s: Fields): string => s.title || title(s.number ?? "Number");

export function nameOf(s: Fields): string {
  if (s.kind === "number") return numberName(s);
  if (s.kind === "clock") return "Clock";
  if (s.kind === "countdown") return `Countdown to ${s.text || s.title || "a day"}`;
  return `"${(s.text ?? "").slice(0, 22)}"`;
}

/** The agent who keeps a number, when it is an agent. */
const keeperOf = (s: Slide): string => (s.figure?.keeper?.startsWith("agt_") ? s.figure.keeper : "");

function colourOf(s: Fields & { figure?: Slide["figure"] }): (typeof COLOURS)[string] {
  const keeper = s.kind === "number" ? keeperOf(s as Slide) : "";
  let name = s.colour ?? (keeper ? recipe(keeper).colour : undefined);
  if (!name) {
    if (s.kind === "number") {
      const sum = [...(s.number ?? "")].reduce((a, c) => a + (c.codePointAt(0) ?? 0), 0);
      name = NUMBER_COLOURS[sum % NUMBER_COLOURS.length];
    } else name = KIND_COLOUR[s.kind];
  }
  return (COLOURS[name ?? ""] ?? COLOURS["stone"])!;
}
export const tintOf = (s: Fields & { figure?: Slide["figure"] }): string => colourOf(s).body;
/** The same colour, dark enough to carry white words. */
export const deepOf = (s: Fields & { figure?: Slide["figure"] }): string => colourOf(s).deep;

/** How far a number is from its goal, in words. */
export function toGo(s: Slide): string {
  const left = Math.round(((s.goal ?? 0) - (s.figure?.value ?? 0)) * 100) / 100;
  const currency = s.figure?.currency;
  const word = !currency && Number.isInteger(left) ? (WORD[left] ?? figure(left)) : figure(left, currency);
  return left <= 0 ? "The goal is reached." : `${word} to go${s.by ? ` by ${shortDay(s.by)}` : ""}.`;
}

const sizeOf = (t: string): number => (t.length < 3 ? 23 : t.length < 4 ? 21 : t.length < 6 ? 17.5 : t.length < 8 ? 14.5 : 11);
/** The keeper's face, large. The television page refuses styles written into markup, so dress() sets them. */
const faceHtml = (id: string): string => `<span class="fc v2-faces">${faceSvg(id, 220, "awake").replaceAll(" style=", " data-style=")}</span>`;

/** The face of the agent who keeps a number, or nothing. */
export const keeperFace = (s: Slide): string => (keeperOf(s) ? faceHtml(keeperOf(s)) : "");

/** The very large figure. Its size is set from data-size once it is in the page. */
const big = (t: string, live = ""): string => `<b class="n" data-size="${sizeOf(t)}"${live}>${esc(t)}</b>`;

function numberSlide(s: Slide): string {
  const f = s.figure;
  if (!f?.known || f.value === undefined) {
    return `<h1>${esc(numberName(s))} <span>${esc(f?.ask || f?.why || "This number is not known yet.")}</span></h1>`;
  }
  const places = s.as === "places" && s.goal !== undefined;
  const bar = s.as === "bar" && s.goal !== undefined;
  let sub = "";
  if (s.goal !== undefined) {
    sub = toGo(s);
  } else if (f.was !== undefined && f.wasName) {
    const was = figure(f.was, f.currency);
    sub = f.wasName === "yesterday" ? `${was} yesterday.` : `${title(f.wasName)} had ${was} by now.`;
  }
  const when = f.periodName ? ` ${lower(f.periodName)}` : "";
  const head = `<h2>${esc(lower(numberName(s)))}${esc(when)}<span>${esc(sub)}</span></h2>`;
  let under = "";
  if (places) {
    const goal = Math.max(1, Math.min(20, Math.floor(s.goal ?? 1)));
    const filled = Math.max(0, Math.min(goal, Math.floor(f.value)));
    const dots = Array.from({ length: goal }, (_, i) => `<i class="${i < filled ? "on" : ""}"></i>`).join("");
    under = `<div class="pl" data-n="${goal}" role="img" aria-label="${filled} of ${goal}">${dots}</div>`;
  } else if (bar) {
    const full = Math.max(0, Math.min(100, (f.value / (s.goal ?? 1)) * 100));
    under = `<div class="bar"><i data-w="${full}"></i></div>`;
  }
  const star = keeperFace(s);
  return `<div class="g1"><div>${big(figure(f.value, f.currency))}${head}</div>${star}</div>${under}`;
}

export function slideHtml(s: Slide, w: When): string {
  if (s.kind === "number") return numberSlide(s);
  if (s.kind === "clock") {
    return `<div class="g2"><div>${big(clock(w.now), " data-clock")}<h2 data-day>${esc(longDay(w.now))}</h2></div></div>`;
  }
  if (s.kind === "countdown") {
    const date = s.date ?? w.today;
    const days = Math.max(0, Math.round((Date.parse(date) - Date.parse(w.today)) / 86_400_000)) || 0;
    const what = s.text || s.title;
    return `<div class="g2"><div>${big(String(days))}<h2>${days === 1 ? "day" : "days"} until ${esc(what || shortDay(date))}<span>${what ? esc(shortDay(date)) : ""}</span></h2></div></div>`;
  }
  const t = s.text ?? "";
  const size = t.length < 18 ? 12 : t.length < 40 ? 9 : t.length < 90 ? 6.6 : 5;
  return `<h1 class="tx" data-size="${size}">${esc(t)}</h1><div class="row two st"></div>`;
}

/** Sizes and colours are set as numbers here, never written into the markup. */
export function dress(el: HTMLElement): void {
  for (const n of Array.from(el.querySelectorAll<SVGElement>("[data-style]"))) n.style.cssText = n.getAttribute("data-style") ?? "";
  for (const n of Array.from(el.querySelectorAll<HTMLElement>("[data-size]"))) n.style.setProperty("--size", n.dataset["size"] ?? "");
  for (const n of Array.from(el.querySelectorAll<HTMLElement>(".pl"))) n.style.setProperty("--n", n.dataset["n"] ?? "1");
  for (const n of Array.from(el.querySelectorAll<HTMLElement>("[data-w]"))) n.style.setProperty("--w", n.dataset["w"] ?? "0");
}
