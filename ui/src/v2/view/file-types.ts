// The viewer's state shapes (split from file.ts).
import type { SurfaceCtx } from "../surface.ts";
import type { Following } from "./file-work.ts";
import type { Version, ViewFile } from "./types.ts";

export type SgState = "open" | "accepted" | "left";
export interface FState {
  id: string;
  sg: Record<number, SgState>;
  vers: Version[];
  vopen: boolean;
  older: boolean;
  look: number | null;
  popen: boolean; /** the words being changed, and the version they began from */ editing?: string | undefined; editBase?: number | undefined; /** the version the open cells began from */ cells?: number | undefined; /** the new name being typed */ naming?: string | undefined; moveto?: { id: string; name: string }[] | null | undefined;
  note: string;
  /** what the person marked in the file, to go with what they type */
  marked: string;
  /** who has the last thing typed, once the server has it */
  sent: { name: string; thread: string } | null;
  /** what was asked about the file and is still being followed */
  work: Following | null;
  tab: number;
  cell: { tab: number; r: number; c: number } | null;
  zoom: number;
  px: number;
  py: number;
  fitMode: boolean;
  slide: number;
  t: number;
  playing: boolean;
  cropped: boolean;
  more: boolean;
  reveal: string | null;
  shown: Set<number>;
}

export const COLS = "ABCDEFGHIJ";
export const IMG_FALLBACK = { w: 1600, h: 1000 };

/** What the moved parts of the viewer read of the viewer's state: live views of the variables inside mountFile. */
export interface FileScope {
  ctx: SurfaceCtx;
  f: ViewFile | null;
  s: FState | null;
  root: HTMLElement | null;
  ac: AbortController;
  timer: number | null;
  paintImg: (() => void) | null;
  ro: ResizeObserver | null;
}
