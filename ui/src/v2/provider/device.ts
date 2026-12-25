// A read answered from what this device saved alone: no request leaves. A screen draws it first and reads the Space as usual, which replaces it (and a refusal there takes it away).
// Every further read a map makes is answered the same way; one that was never saved counts as refused, so a map that can do without it does, and one that cannot gives nothing.
import type { LiveClient, LiveMaps } from "./types.ts";

export function createPeek(client: LiveClient, maps: LiveMaps): (name: string, input?: unknown) => Promise<unknown> {
  const saved = async (cap: string, input: unknown): Promise<unknown> => {
    const v = client.recall?.(cap, input as Record<string, unknown>);
    if (v === undefined) throw new Error("not saved");
    return v;
  };
  const offline: LiveClient = { ...client, call: saved };
  return async (name, input) => {
    if (name.startsWith("session.")) return client.session?.read(name.slice("session.".length) as "me");
    const m = maps.get?.[name];
    if (!m || !client.recall) return undefined;
    try {
      const asked = m.input ? await m.input(input, saved, offline) : input;
      const raw = await saved(m.cap, asked);
      const also = m.also ? await saved(m.also.cap, m.also.input ? m.also.input(input) : input) : undefined;
      return m.out ? await m.out(raw, input, also, saved, offline) : raw;
    } catch { // standard-ok: what cannot be made from what was saved waits for the Space
      return undefined;
    }
  };
}
