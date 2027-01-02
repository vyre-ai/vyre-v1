// What a 2.0 screen asks the app about a person (ui/src/v2/older.ts). No address of an old screen is made here: nothing in 2.0 opens one.
import type { Older, OlderId } from "../../../../ui/src/v2/older.ts";
import { pageById } from "../console/shell/nav.ts";
import { PHONE_BELOW } from "../shell/session/mobile-map.ts";
import type { SpaceKind } from "../shell/providers/runtime.tsx";
import { openDial } from "./dial-door.ts";
import { leaveOld, moveForSure } from "./front.ts";

export interface Who {
  kind: SpaceKind;
  /** Absent: the server does not say, so nothing is hidden (runtime.tsx). */
  permissions?: ReadonlySet<string> | undefined;
  /** Only the built-in Member or Guest roles. */
  plain?: boolean | undefined;
  /** Is the window a phone's now? The Console does not open there. */
  narrow?: (() => boolean) | undefined;
}

export const phoneWindow = (): boolean => {
  const width = (globalThis as { innerWidth?: number }).innerWidth ?? 0;
  return width > 0 && width < PHONE_BELOW;
};

export const BACK_KEY = "vyre.v2.back";

interface Page {
  history?: { state: unknown };
  location?: { pathname: string; search: string; assign(u: string): void };
  sessionStorage?: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
  addEventListener?(type: "pagehide", fn: () => void, o: { once: boolean }): void;
}

/** The 2.0 page to go back to, or null: only an address inside /v2 is ever followed. */
export const backAddress = (saved: string | null): string | null => (saved !== null && /^\/v2(?=$|[/?])/.test(saved) ? saved : null);

/** Back in 2.0 by any road: the way back has done its job. */
export const forgetBack = (): void => (globalThis as Page).sessionStorage?.removeItem(BACK_KEY);

/** Leaves the old screens for the 2.0 page the person came from, else the front. */
export const goBack = (): void => {
  const g = globalThis as Page;
  const to = savedBack() ?? "/v2";
  forgetBack();
  // an old page that is still starting writes ?old again, so the tab leaves the old screens at every try
  const stop = moveForSure(() => {
    leaveOld();
    g.location?.assign(to);
  });
  // a page the browser keeps for its Back button would go on counting when it is shown again
  g.addEventListener?.("pagehide", stop, { once: true });
};

export const savedBack = (): string | null => backAddress((globalThis as Page).sessionStorage?.getItem(BACK_KEY) ?? null);

export const createOlder =
  (who: Who): Older =>
  (id) => {
    // calling a number is done right here, on the card (dialing.ts)
    if (id === "dial") return () => openDial();
    // "numbers" only says who may keep the company phone numbers: their page is in 2.0 Settings (ui/src/v2/more.ts)
    if (who.kind === "personal") return "absent";
    const may = who.permissions ? who.permissions.has("console.access") && who.permissions.has(pageById("numbers")!.needs) : who.plain !== true;
    if (!may) return null;
    return (who.narrow ?? phoneWindow)() ? "computer" : () => {};
  };
