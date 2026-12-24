// Every read and action of the "what a project is made of" surface.
import type { Kinds, Made, Setup } from './types.ts';

export interface Queries {
  /** The nine parts and two guards of one project, each with its items. */
  'make.made': { in: { id: string }; out: Made };
  /** The plain explanation of the parts and guards, each with an example from this Space. */
  'make.kinds': { in: Record<string, never>; out: Kinds };
  /** The set-up of a project as it stands. `mode` 'still' and 'done' fix it for pictures. Watched, it arrives as the set-up proceeds. */
  'make.setup': { in: { id: string; mode?: 'live' | 'still' | 'done' }; out: Setup };
}
export interface Actions {
  /** Said in words: change what this project is made of. */
  'make.change': { in: { id: string; text: string }; out: { ok: true } };
  /** Watch the set-up again from the start. */
  'make.replay': { in: { id: string }; out: { ok: true } };
}
