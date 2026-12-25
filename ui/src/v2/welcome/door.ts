// Step 1, welcome: three doors on the line. Pressing one says how the person comes in; the frame decides what follows.
import type { Step, StepCtx } from "./types.ts";

// The pen for the drawings is in steps.css, by data-ink: the colour tokens are the page's own.
const G = 'data-ink="g"';
const L = 'data-ink="l"';
export const KEY_ART = `<circle cx="56" cy="36" r="25" ${G}/><circle cx="56" cy="29" r="6.500" ${L}/><path d="M50 60h12v66H50z" ${G}/><path d="M62 94h16v11H62M62 112h12v11H62" ${G}/>`;

const door = (how: string, place: string, title: string, sub: string, art: string): string =>
  `<button type="button" class="wl-dr ${place}" data-a="how" data-v="${how}"><svg viewBox="0 0 112 128" aria-hidden="true">${art}</svg><span class="wl-t">${title}<span>${sub}</span></span></button>`;

const doors = (owner: boolean): string =>
  door("new", owner ? "d1 two" : "d1", "Start fresh", "For you or your company", `<path d="M22 127V26a14 14 0 0 1 14-14h40a14 14 0 0 1 14 14v101z" ${G}/><path class="lit" d="M25 126V27a12 12 0 0 1 12-12h38a12 12 0 0 1 12 12v99z"/><g class="leaf"><path d="M22 127V26a14 14 0 0 1 14-14h40a14 14 0 0 1 14 14v101z" ${G}/><circle cx="78" cy="74" r="3.400" data-ink="dot"/></g>`) +
  (owner ? "" : door("invited", "d2", "I was invited", "Open the link you got", `<path d="M6 66v49a12 12 0 0 0 12 12h76a12 12 0 0 0 12-12V66z" ${G}/><path class="flap" d="M8 63L49 32a12 12 0 0 1 14 0l41 31z" ${G}/><g class="letter"><rect x="19" y="60" width="74" height="60" rx="6" fill="var(--ink)"/><path d="M31 75h34M31 87h50" stroke="var(--main)" stroke-width="3.600" stroke-linecap="round"/></g><path d="M6 65v50a12 12 0 0 0 12 12h76a12 12 0 0 0 12-12V65L63 98a12 12 0 0 1-14 0z" ${G}/><path class="shut" d="M6 65L49 98a12 12 0 0 0 14 0l43-33a12 12 0 0 0-12-12H18a12 12 0 0 0-12 12z" ${G}/>`)) +
  door("have", owner ? "d3 two" : "d3", "I have Vyre", "Sign in", `<g class="key">${KEY_ART}</g>`);

export const doorStep: Step = {
  key: "door",
  open(c: StepCtx) {
    c.head("Welcome to Vyre.");
    c.floor.innerHTML = doors(c.env.ownerLink === true); // standard-ok: fixed drawing, no value from outside
    c.under.innerHTML = "";
    c.floor.addEventListener(
      "click",
      (e) => {
        const b = (e.target as { closest?(s: string): { dataset: Record<string, string> } | null }).closest?.("[data-a=how]");
        const how = b?.dataset.v;
        if (how === "new" || how === "invited" || how === "have") c.done({ how });
      },
      { signal: c.signal },
    );
  },
};
