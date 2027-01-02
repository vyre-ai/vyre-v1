// Small helpers: icons, money, a person's mark, an agent's face (the shared faces draw it).
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import type { FaceState } from "../faces/draw.ts";
import { nameOf } from "../faces/index.ts";
import { money } from "../money.ts";
import { ICONS } from "./icons.ts";
import type { Agent, Person, Project } from "./types.ts";

export { esc };

/** An icon, as static markup. `label` is for the button that holds it, never for the icon itself. */
export const ic = (name: string, cls = ""): string =>
  `<svg class="i${cls ? " " + cls : ""}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;

/** Real money only: nothing at zero, "of $600" only when a budget is set (L59). */
export const moneyOf = (p: Pick<Project, "spent" | "budget">): string =>
  p.spent > 0 ? money(p.spent) + (p.budget ? " of " + money(p.budget) : "") : "";

/** Two letters and a steady colour from a name, so a person keeps theirs. */
export function personOf(id: string, name: string): Person {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  const initials = name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase().replace(/^II$/, "I") || "?";
  return { id, name, initials, color: `hsl(${h} 38% 46%)` };
}

export const personHtml = (p: Person, size: number): string =>
  `<span class="vfp" role="img" aria-label="${esc(p.name)}" style="--s:${size}px;--c:${esc(p.color)}">${esc(p.initials)}</span>`;

const STATE: Record<string, FaceState> = { awake: "awake", resting: "resting", working: "working", needs: "needs" };
/** An agent's face as markup: the shared faces draw the svg, the shell only wraps it (the host loads faces.css). */
export function faceHtml(a: Agent, size: number): string {
  const st = STATE[a.state ?? "awake"] ?? "awake";
  return `<span class="v2-faces" data-agent="${esc(a.id)}" data-state="${st}" role="img" aria-label="${esc(a.name || nameOf(a.id))}" style="width:${size}px;height:${size}px">${faceSvg(a.id, size, st)}</span>`;
}
export const stackHtml = (list: Agent[], size: number): string => `<span class="stack">${list.map((a) => faceHtml(a, size)).join("")}</span>`;

/* reading a loose answer of the server: what is not of the asked kind is the default */
export type Rec = Record<string, unknown>;
export const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
export const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
export const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
