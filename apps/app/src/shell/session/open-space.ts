// The address of the Space that is open in this window, or null when none is (sign-in, lock, Your Spaces). The shell says it while it is on screen; what speaks about one Space reads it.
let at: string | null = null;
const listeners = new Set<() => void>();
const tell = (): void => {
  for (const l of [...listeners]) l();
};

export const openSpace = {
  get: (): string | null => at,
  /** Say this Space is open. Returns what says it was closed; a later Space that already took its place stays. */
  enter(address: string): () => void {
    at = address;
    tell();
    return () => {
      if (at !== address) return;
      at = null;
      tell();
    };
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};
