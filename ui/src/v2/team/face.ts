// A face in its host element: the face styles only reach inside .v2-faces.
import { faceSvg } from "../faces/draw.ts";
import type { FaceState } from "../faces/draw.ts";

export const face = (seed: string, size: number, state: FaceState): string =>
  `<span class="v2-faces vf" style="width:${size}px;height:${size}px" aria-hidden="true">${faceSvg(seed, size, state)}</span>`;
