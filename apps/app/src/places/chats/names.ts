// A name for someone the page has no name for (not loaded yet, left the Space, an outside agent): a plain word, never the id. The words are in lib/who.ts, shared with the newer screens.
import { unnamed, whoName } from "../../../../../lib/who.ts";

export { unnamed };

/** The name from a lookup, else the plain word. */
export const nameOr = (name: string | undefined, id: string): string => (name ? whoName(id, name) : unnamed(id));
