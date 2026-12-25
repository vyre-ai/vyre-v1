// The big face on the line. Its eyes follow the pointer, except while it thinks or when less motion is wanted.
import { faceSvg } from "../faces/draw.ts";
import { COLOURS, recipe } from "../faces/shapes.ts";
import type { WhoState } from "./types.ts";

/** Who stands there before the person has made a face of their own. */
export const FIRST_FACE = "f.dome.sky.sprout";

export interface Who {
  show(state: WhoState, face: string, play?: "pop" | "wake"): void;
}

export function createWho(root: HTMLElement, el: HTMLElement, signal: AbortSignal, still: () => boolean): Who {
  let thinking = false;
  root.addEventListener(
    "pointermove",
    (e) => {
      if (thinking || still()) return;
      const g = el.querySelector<SVGGElement>(".vf-e");
      if (!g) return;
      const b = g.getBoundingClientRect(), x = e.clientX - b.x - b.width / 2, y = e.clientY - b.y - b.height / 2, l = Math.hypot(x, y) || 1, k = Math.min(1, l / 260);
      g.style.transform = `translate(${((x / l) * 4.5 * k).toFixed(1)}px,${((y / l) * 3 * k).toFixed(1)}px)`;
    },
    { signal },
  );
  return {
    show(state, face, play) {
      thinking = state === "thinking";
      el.dataset["state"] = state;
      el.dataset["face"] = face;
      el.innerHTML = `<span class="v2-faces">${faceSvg(face, 280, state === "resting" ? "resting" : "awake")}</span>`; // standard-ok: built from constants and numbers only (draw.ts)
      root.style.setProperty("--who", (COLOURS[recipe(face).colour] ?? COLOURS["sky"]!).body);
      el.classList.remove("pop", "wake");
      if (!play) return;
      void el.offsetWidth; // the same move twice in a row starts again
      el.classList.add(play);
    },
  };
}
