const taken = new Map<string, { s: number; e: number }[]>();

/** Holds a time while its booking is being written, so two people who press at once cannot both get records, a meeting or a mail. Null when it is already held. */
export function holdTime(space: string, hostId: string, s: number, e: number, buffer: number): (() => void) | null {
  const key = `${space}/${hostId}`;
  const list = taken.get(key) ?? [];
  if (list.some((t) => t.s < e + buffer && t.e > s - buffer)) return null;
  const mine = { s, e };
  taken.set(key, [...list, mine]);
  return () => {
    const rest = (taken.get(key) ?? []).filter((t) => t !== mine);
    if (rest.length > 0) taken.set(key, rest);
    else taken.delete(key);
  };
}
