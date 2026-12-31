// The markup around the slides: the frame, the slides on the left, the foot, and the states. Words as in the approved drawing.
import { esc } from "../esc.ts";
import { dress, nameOf, slideHtml, tintOf } from "./slides.ts";
import type { When } from "./slides.ts";
import type { Slide } from "./queries.ts";
import { shape } from "../shape.ts";

export interface View {
  slides: Slide[];
  canChange: boolean;
  today: string;
  i: number;
  paused: boolean;
  /** Adding a slide: choosing what, or writing the message. */
  adding: "" | "choose" | "message";
  note: string;
  canUndo: boolean;
  /** The TVs that were let in, and the box for a new one's code. */
  screens: string[];
  pairing: boolean;
  typed: string;
  problem: string;
  /** The shell has no box for this window, so the TV shows its own. */
  box?: boolean;
}

export const SECONDS = 12;

const ic = (d: string, size = 18, stroke = 1.8): string =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

export const stateHtml = (state: "loading" | "failed" | "refused"): string => {
  if (state === "loading") return shape("tiles");
  const why = state === "refused" ? "You can no longer see the TV." : "The TV could not be loaded.";
  return `<div class="tv-state" role="alert"><p>${why}</p><button class="b2" data-a="retry">Try again</button></div>`;
};

export const frameHtml = (place: string, time: string): string =>
  `<div class="tvw"><div class="stw"><div class="str" role="group" aria-label="Slides"></div></div><div class="stb"><div class="tvs stg" role="group" aria-label="Office TV"><header><b>${esc(place)}</b><span></span><time>${esc(time)}</time></header></div></div><div class="tvu"></div></div>`;

export function stripHtml(v: View, w: When): string {
  const thumbs = v.slides.map((s, i) => {
    const name = esc(nameOf(s));
    const remove = v.canChange && v.slides.length > 1
      ? `<button class="x" data-a="del" data-k="${esc(s.id)}" aria-label="Remove ${name}">${ic("M6 6l12 12M18 6L6 18", 12, 2.6)}</button>`
      : "";
    return `<div class="th" data-id="${esc(s.id)}"><button class="tb" data-a="go" data-k="${esc(s.id)}" title="${name}" aria-label="Slide ${i + 1}, ${name}"><span class="tvs mini" data-tint="${tintOf(s)}" aria-hidden="true"><span class="sc">${slideHtml(s, w)}</span></span></button>${remove}</div>`;
  });
  const add = v.canChange
    ? `<div class="th ad" data-id="add"><button class="tb pls" data-a="add" aria-label="Add a slide" title="Add a slide">${ic("M12 5v14M5 12h14", 22, 1.7)}</button></div>`
    : "";
  return thumbs.join("") + add;
}

const CHOICES = '<div class="ex"><button data-a="add-clock">A clock</button><button data-a="add-message">A message</button></div>';

/** What the stage says when there is no slide to show: none yet, or one is being added. */
export function askHtml(v: View): string {
  if (v.adding) return `<h1 class="xl">What should it show?</h1>${CHOICES}`;
  return `<h1 class="xl">The TV has no slides yet.${v.canChange ? "" : "<br><span>An admin can add them.</span>"}</h1>${v.canChange ? CHOICES : ""}`;
}

/** The address a television opens. */
const tvAddress = (): string => (globalThis.location?.host ? `${globalThis.location.host}/tv` : "your Vyre address followed by /tv");

const codeHtml = (v: View): string =>
  `<form data-closes class="tvr pf"><label>On the TV, open <b>${esc(tvAddress())}</b>. Then type its code</label><input name="code" data-a="code" maxlength="4" value="${esc(v.typed)}" placeholder="ABCD" aria-label="Code on the TV" autocomplete="off" spellcheck="false">${v.problem ? `<p class="nt" role="alert">${esc(v.problem)}</p>` : ""}<button type="button" class="lk" data-shut data-a="nopair">Cancel</button></form>`;

export function footHtml(v: View): string {
  if (v.pairing) return codeHtml(v);
  const note = v.note
    ? `<p class="nt" role="status">${esc(v.note)}${v.canUndo ? ' <button class="lk" data-a="undo">Undo</button>' : ""}</p>`
    : "";
  if (v.adding === "message") {
    return `<form data-closes class="tvr pf">${note}<input name="words" maxlength="200" aria-label="The words" placeholder="The words" autocomplete="off"><button class="b1" type="submit">Add</button><button type="button" class="lk" data-shut data-a="noadd">Cancel</button></form>`;
  }
  let left = note;
  const s = v.slides[v.i];
  if (!left && v.adding) left = '<p class="nt" data-closes><button class="lk" data-shut data-a="noadd">Cancel</button></p>';
  else if (!left && s) {
    const wait = v.paused ? ", paused" : v.slides.length > 1 ? `, ${s.seconds ?? SECONDS} seconds` : "";
    left = `<div class="pp"><button data-a="prev" aria-label="Slide before">${ic("M15 5l-7 7 7 7")}</button><button data-a="pause" aria-label="${v.paused ? "Play" : "Pause"}">${ic(v.paused ? "M8 5.5v13l10.5-6.5z" : "M9 6v12M15 6v12")}</button><button data-a="next" aria-label="Next slide">${ic("M9 5l7 7-7 7")}</button><i class="go"><i></i></i><span>${v.i + 1} of ${v.slides.length}${wait}</span></div>`;
  }
  const full = v.slides.length ? '<button class="b2" data-a="full">Full screen</button>' : "";
  const tv = !v.canChange
    ? ""
    : v.screens.length
      ? '<span class="onn">On your TV now <button class="lk" data-a="off">Stop</button></span>'
      : '<button class="b1" data-a="pair">Put it on a TV</button>';
  const can = v.canChange && !v.note && !v.adding && v.slides.some((x) => x.kind === "number" && x.goal !== undefined && x.figure?.known);
  const own = v.box && v.canChange ? '<form data-closes class="tvr pf"><input name="say" maxlength="200" aria-label="Add a slide, or change this one" placeholder="Add a slide, or change this one" autocomplete="off"></form>' : "";
  return `${own}<div class="tvr">${left}<span class="sp"></span>${can ? '<button class="lk" data-a="win">Try a win</button>' : ""}${full}${tv}</div>`;
}

export function fillStrip(strip: HTMLElement, v: View, w: When): void {
  const top = strip.scrollTop;
  strip.innerHTML = stripHtml(v, w); // standard-ok: stripHtml() puts every value through esc()
  for (const m of Array.from(strip.querySelectorAll<HTMLElement>("[data-tint]"))) m.style.setProperty("--tc", m.dataset["tint"] ?? "");
  dress(strip);
  strip.scrollTop = top;
}
