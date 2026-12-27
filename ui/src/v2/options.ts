// Which reply still has its options to press: the newest message, when an agent wrote it. Once anything was said after it the moment has passed, and older options are only read.

export function optionsIn<M extends { k: string; by?: string }>(messages: readonly M[], sending: boolean): M | null {
  const last = sending ? undefined : messages.findLast((m) => m.k === "m");
  return last?.by?.startsWith("agt_") ? last : null;
}
