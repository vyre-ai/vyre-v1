// What this device saved, as a surface reads it: drawn at once, before the Space answers.
import type { LiveClient, LiveMap } from "./types.ts";

/** A watch's answer made from saved answers alone, without asking the Space anything; undefined when any part of it is missing or the map needs a call to make it. */
export function recalled(client: LiveClient, m: LiveMap, input: unknown): unknown {
  if (!client.recall) return undefined;
  const noCall = (): never => {
    throw new Error("needs a call");
  };
  const ready = (v: unknown): unknown => {
    if (!(v instanceof Promise)) return v;
    // a map that needs a call rejects: that answer is "not saved", and the Space is asked as before
    void v.catch((e: unknown) => ({ notSaved: e }));
    return undefined;
  };
  const saved = (cap: string, i: unknown): unknown => (i === undefined || (typeof i === "object" && i !== null) ? client.recall?.(cap, i as Record<string, unknown> | undefined) : undefined);
  try {
    const asked = m.input ? ready(m.input(input, noCall)) : input;
    if (m.input && asked === undefined) return undefined;
    const main = saved(m.cap, asked);
    if (main === undefined) return undefined;
    const also = m.also ? saved(m.also.cap, m.also.input ? m.also.input(input) : input) : undefined;
    if (m.also && also === undefined) return undefined;
    return m.out ? ready(m.out(main, input, also, noCall)) : main;
  } catch {
    // a map that cannot be made from what was saved waits for the Space, as before
    return undefined;
  }
}
