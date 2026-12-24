// What a held call points at (modules/gate/stands.ts) is read as whoever asked for the call: they must be able to open what they send, so the card, Allow and a later send all see the same thing.
import type { Invoke } from "../invoke.ts";

export interface Asker {
  principal: { kind: string; id: string };
  actingFor?: string | undefined;
}

export type ReadAs = (who: Asker, cap: string, input: unknown) => Promise<unknown>;

/** Reading only: anything that is not a read is refused before it reaches the door. */
export function createReadAs(a: { spaceId: string; reads: ReadonlySet<string>; invoke: Invoke }): ReadAs {
  return async (who, cap, input) => {
    if (!a.reads.has(cap)) throw new Error(`${cap} is not a read`);
    const r = await a.invoke(cap, input, {
      space: a.spaceId,
      principal: who.principal as Parameters<Invoke>[2]["principal"],
      ...(who.actingFor ? { actingFor: who.actingFor } : {}),
      origin: "gate",
    });
    if (r.status !== "ok") throw new Error(`${cap} did not answer`);
    return r.output;
  };
}
