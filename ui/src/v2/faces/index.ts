// Agent faces for every surface: one place draws them. `face(el, agentId, size)` puts a face in an element, `faceStack` puts up to three with +N, `workingDot` puts the small dot that says something is being worked on.
// Sizes 16, 20, 24, 28, 32 and 44 are the ones the design uses (any size draws). The same in light and dark. Put faces.css on the page.
import type { Surface, SurfaceCtx } from "../surface.ts";
import { SIZES, faceSvg, normState } from "./draw.ts";
import type { FaceState } from "./draw.ts";
import { CAST, knownName, lineTones, recipe } from "./shapes.ts";
import { whoName } from "../../../../lib/who.ts";

export type { FaceState } from "./draw.ts";
export { SIZES, STATES } from "./draw.ts";
export { COLOURS } from "./shapes.ts";
export { CAST, recipe };

export interface FaceOpts {
  /** the agent's name for the screen reader; default: the id with a capital */
  name?: string;
  /** what the face is doing: its eyes, a mark, the working ring. Default: idle (awake and still, for a face beside a message). */
  state?: FaceState | string;
}

/** A name from an id when none is given: "sage" is "Sage". */
export const nameOf = (agentId: string): string => {
  const n = whoName(agentId, knownName(agentId));
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : "Agent";
};

const STATE_WORD: Record<string, string> = { working: ", working", needs: ", needs you", done: ", done", error: ", stopped with an error", resting: ", resting" };

/** Draw an agent's face in `el`, `size` px square. The element is named for a screen reader ("Sage", "Sage, working"). Drawing again replaces the face. */
export function face(el: HTMLElement, agentId: string, size: number, opts: FaceOpts = {}): void {
  const st = normState(opts.state);
  el.classList.add("v2-faces");
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", (opts.name ?? nameOf(agentId)) + (STATE_WORD[st] ?? ""));
  el.dataset["agent"] = agentId;
  el.dataset["state"] = st;
  el.innerHTML = faceSvg(agentId, size, st); // standard-ok: the markup is built from constants and numbers only (draw.ts), never from text
}

/** Up to three faces overlapping, then "+N" for the rest. `agents` are ids; `names` (same order) name them for the screen reader. */
export function faceStack(el: HTMLElement, agents: readonly string[], size: number, opts: { names?: readonly string[]; max?: number } = {}): void {
  const max = Math.min(3, opts.max ?? 3);
  const shown = agents.slice(0, max);
  const more = agents.length - shown.length;
  el.classList.add("v2-faces", "vf-stack");
  el.style.setProperty("--vf-s", `${size}px`);
  el.replaceChildren();
  shown.forEach((id, i) => {
    const f = document.createElement("span");
    face(f, id, size, opts.names?.[i] ? { name: opts.names[i] } : {});
    el.appendChild(f);
  });
  if (more > 0) {
    const m = document.createElement("span");
    m.className = "vf-more";
    m.textContent = `+${more}`;
    m.setAttribute("aria-hidden", "true");
    el.appendChild(m);
  }
  const names = agents.map((id, i) => opts.names?.[i] ?? nameOf(id));
  el.setAttribute("role", "img");
  const list = (xs: string[]): string => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  el.setAttribute("aria-label", more > 0 ? `${names.slice(0, max).join(", ")} and ${more} more` : list(names));
}

/** The small dot for "an agent is working on this": 6 px, in the agent's own line colour (or in ink when no agent is named). */
export function workingDot(el: HTMLElement, agentId?: string): void {
  el.classList.add("v2-faces", "vf-dot");
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", agentId ? `${nameOf(agentId)} is working` : "Working");
  if (agentId) {
    const t = lineTones(recipe(agentId).colour);
    el.style.setProperty("--vf-l", t.light);
    el.style.setProperty("--vf-d", t.dark);
  }
}

/** The faces as a surface, for the harness and for looking: every cast face at every size, then a stack and the dot. Not a screen of the product. */
export function mount(el: HTMLElement, ctx: SurfaceCtx): Surface {
  el.classList.add("v2");
  el.dataset["theme"] = ctx.theme;
  const draw = (): void => {
    el.replaceChildren();
    const box = document.createElement("div");
    box.style.cssText = "padding:16px;background:var(--main);color:var(--ink);font:13px var(--font)";
    for (const id of Object.keys(CAST)) {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;align-items:center;gap:14px;margin:6px 0";
      const label = document.createElement("b");
      label.className = "v2-faces vf-lab";
      label.style.cssText = "width:60px;font-weight:500";
      label.textContent = id;
      row.appendChild(label);
      for (const s of SIZES) {
        const h = document.createElement("span");
        face(h, id, s);
        row.appendChild(h);
      }
      box.appendChild(row);
    }
    const last = document.createElement("div");
    last.style.cssText = "display:flex;align-items:center;gap:14px;margin:10px 0";
    const st = document.createElement("span");
    faceStack(st, Object.keys(CAST), 28);
    const dot = document.createElement("span");
    workingDot(dot, "sage");
    last.append(st, dot);
    box.appendChild(last);
    el.appendChild(box);
  };
  draw();
  return {
    update(next) {
      if (next.theme) el.dataset["theme"] = next.theme;
      draw();
    },
    unmount() {
      el.replaceChildren();
    },
  };
}
