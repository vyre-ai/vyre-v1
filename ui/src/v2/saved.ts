// A page opens with what this device already holds, then fills in from the Space. A screen runs its own load twice: here first, then for real.
import type { SurfaceData } from "./surface.ts";

/** The answer a load gives from saved reads alone, or null when they are not enough (a first visit). Nothing is asked of the Space. */
export async function fromSaved<T>(data: SurfaceData, load: (saved: SurfaceData) => Promise<T>): Promise<T | null> {
  if (!data.saved) return null;
  const get = async (q: string, input?: unknown): Promise<unknown> => {
    const v = data.saved!(q, input);
    if (v === undefined) throw new Error("not saved");
    return v;
  };
  try {
    return await load({ ...data, get });
  } catch {
    // not enough is saved to draw this page: it waits for the Space
    return null;
  }
}
