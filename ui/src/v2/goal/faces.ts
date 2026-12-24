// Faces of agents and people on the goal page. An agent is drawn by the shared faces (../faces), the same as in the chat; a person has no drawing yet, so an initial in a circle stands in.
import { esc } from "../esc.ts";
import { faceSvg, normState } from "../faces/draw.ts";

/** An agent's face in a given state, as markup (every value escaped). */
export function face(k: string, size: number, state: string, name: string): string {
  return `<span class="v2-faces vf" data-agent="${esc(k)}" data-size="${size}" data-state="${esc(state)}" title="${esc(name)}" style="--s:${size}px">${faceSvg(k, size, normState(state))}</span>`;
}

/** A person's face. */
export function person(size: number, name: string): string {
  return `<span class="vf" data-size="${size}" style="--s:${size}px"><span class="vf-fb" aria-hidden="true">${esc(name.charAt(0).toUpperCase())}</span></span>`;
}
