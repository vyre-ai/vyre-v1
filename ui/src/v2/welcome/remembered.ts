// What a person already said yes to about themselves: the private lines of their own Memory.
import type { Call } from "./types.ts";

/** No more than fit on a page; the rest stays in Memory as it is. */
export const MOST = 10;

export async function remembered(call: Call): Promise<string[]> {
  const all = ((await call("memory.profile.get", {})) as { private?: unknown } | null)?.private;
  const texts = (Array.isArray(all) ? all : []).map((f: { text?: unknown } | null) => (typeof f?.text === "string" ? f.text : ""));
  return [...new Set(texts.filter((t) => t.trim()))];
}
