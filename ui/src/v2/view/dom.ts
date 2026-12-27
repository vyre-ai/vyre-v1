// Small helpers both halves of the surface use. Static markup (icons, art) is built here; every value from data goes through esc().
import { whoName } from "../../../../lib/who.ts";
import { esc } from "../esc.ts";
import { faceSvg, normState } from "../faces/draw.ts";

export { esc };

export const icon = (d: string, w = 1.6): string =>
  `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

interface HostFaces {
  face?: (k: string, o: { size: number; state?: string }) => string;
  scan?: (el: Element) => void;
}
const hostFaces = (): HostFaces | undefined => (globalThis as { VyFaces?: HostFaces }).VyFaces;

/** A letter known better than the id's own: the signed-in person's. */
export const INITIAL: Record<string, string> = {};

/** A person, a service or a group: shown as a letter. Every other id is an agent. */
const NOT_AN_AGENT = /^((usr|svc|grp)_|jordan$)/;
/** Who did it, as a picture. An agent has the face it has everywhere (the host may draw it itself, VyFaces); a person is a quiet disc with the first letter, set as text. */
export const face = (agent: string, size: number, state = "idle"): string => {
  const hf = hostFaces();
  const own = NOT_AN_AGENT.test(agent) ? "" : faceSvg(agent, size, normState(state));
  const inner = hf?.face ? hf.face(agent, { size, state }) : own;
  /* the letter is the name's, not the id's */
  const fallback = inner ? "" : esc((INITIAL[agent] ?? (AGN[agent] && agent !== "jordan" ? AGN[agent] : agentName(agent))).slice(0, 1).toUpperCase());
  return `<span class="vf${inner && !hf?.face ? " v2-faces" : ""}" data-agent="${esc(agent)}" data-size="${size}" data-state="${esc(state)}" style="--s:${size}px">${inner}${fallback ? `<span class="vf-l" aria-hidden="true">${fallback}</span>` : ""}</span>`;
};
/** A word that does something: every press on these pages is one of these. */
export const w = (a: string, txt: string, extra = "", cls = ""): string =>
  `<span role="button" tabindex="0" class="w${cls ? " " + cls : ""}" data-a="${a}" ${extra}>${txt}</span>`;
export const scanFaces = (el: Element): void => {
  hostFaces()?.scan?.(el);
};

export const motionOK = (): boolean =>
  !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) &&
  !document.documentElement.hasAttribute("data-vf-still");

export const money = (n: number): string => "$" + Math.round(n).toLocaleString("en-US");
export const num = (n: number): string => Math.round(n).toLocaleString("en-US");
export const mmss = (t: number): string => {
  const s = Math.max(0, Math.round(t));
  return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
};

export const AGN: Record<string, string> = { mira: "Mira", otto: "Otto", jordan: "You", sage: "Sage", rook: "Rook" };
export const agentName = (id: string): string => whoName(id, AGN[id]);

/** The element a target is, narrowed. */
export const closestEl = (t: EventTarget | null, sel: string): HTMLElement | null =>
  t instanceof Element ? (t.closest(sel) as HTMLElement | null) : null;

/** Replace an element's content with markup that a drawer built. Each drawer puts every value from data through esc() or sets it as text; this is the one place the markup is parsed. */
export const setMarkup = (el: Element, html: string): void => {
  el.innerHTML = html; // standard-ok: the markup is built by this surface's drawers, which escape every value from data
};
