// The files waiting to be sent, as chips with a way to take each one out. The one composer and a surface's own box draw them alike.
import { esc } from "./esc.ts";

/** `press` is the attribute the host's click table reads ("data-act" in the shell); the pressed chip carries its place in `data-k`. */
export const fileChipsHtml = (names: string[], press: "data-act" | "data-a", act: string): string =>
  `<div class="v-chips">${names
    .map((n, i) => `<span class="v-chip"><span>${esc(n)}</span><button type="button" ${press}="${esc(act)}" data-k="${i}" aria-label="Remove ${esc(n)}">×</button></span>`)
    .join("")}</div>`;
