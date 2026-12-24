// Faces of agents and people. The shell supplies them as window.VyFaces (the prototype's faces.js); without it a plain initial in a circle stands in, so the surface never draws a hole.
import { esc } from "../esc.ts";

interface FacesApi {
  face?(k: string, o: { size: number; state: string }): string;
  person?(k: string, o: { size: number }): string;
  scan?(el: unknown): void;
}
const api = (): FacesApi | undefined => (globalThis as { VyFaces?: FacesApi }).VyFaces;

/** An agent's face in a given state, as markup (every value escaped). */
export function face(k: string, size: number, state: string, name: string): string {
  const f = api();
  const inner = f?.face ? f.face(k, { size, state }) : `<span class="vf-fb" aria-hidden="true">${esc(name.charAt(0).toUpperCase())}</span>`;
  return `<span class="vf" data-agent="${esc(k)}" data-size="${size}" data-state="${esc(state)}" style="--s:${size}px">${inner}</span>`;
}

/** A person's face. */
export function person(k: string, size: number, name: string): string {
  const f = api();
  if (f?.person) return f.person(k, { size });
  return `<span class="vf" data-size="${size}" style="--s:${size}px"><span class="vf-fb" aria-hidden="true">${esc(name.charAt(0).toUpperCase())}</span></span>`;
}

/** Let the shell's faces start animating what was just drawn. */
export function scan(el: unknown): void {
  api()?.scan?.(el);
}
