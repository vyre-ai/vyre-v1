// The door to the call card: a "Call a number" line presses it, the card's owner (dialing.ts) is behind it. No imports, so anything may ask without bringing the calling code along.
let door: (() => void) | null = null;

export const setDialDoor = (open: (() => void) | null): void => {
  door = open;
};

export const openDial = (): void => door?.();
