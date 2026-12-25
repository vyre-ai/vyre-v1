// The password between "you" and "key": in memory only, never in Facts, a draft, an address or a log. A reload loses it, and the person types it again and gets a new code.
export interface Draft { user: string; password: string }

let held: Draft | null = null;
let line = "";

export const hold = (d: Draft): void => { held = { ...d }; };
export const heldDraft = (): Draft | null => held;
export const forget = (): void => { held = null; };

/** Why the person was sent back to "you" (a username that is taken), shown there once. */
export const tellYou = (why: string): void => { line = why; };
export const takeLine = (): string => { const l = line; line = ""; return l; };
