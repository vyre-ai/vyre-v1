// A face in its host element: the face styles only reach inside .v2-faces.
import { faceSvg } from "../faces/draw.ts";
import type { FaceState } from "../faces/draw.ts";

export const face = (seed: string, size: number, state: FaceState): string =>
  `<span class="v2-faces vf" style="width:${size}px;height:${size}px" aria-hidden="true">${faceSvg(seed, size, state)}</span>`;

/** The large face of a page. Its size is a variable and not a width of its own, so the narrow layout can make it smaller with an ordinary rule. */
export const bigFace = (seed: string, size: number, state: FaceState): string =>
  `<span class="v2-faces vf" style="--big:${size}px" aria-hidden="true">${faceSvg(seed, size, state)}</span>`;
