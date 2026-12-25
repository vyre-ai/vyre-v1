// The light and dark button on the claim page's welcome. Nobody is signed in yet, so the choice is kept for this device, where the first frame of a reload reads it, and handed to the person once the account exists.
import { createThemeController } from "../../../../../ui/src/theme/controller.ts";
import { chooseLook } from "../../shell/providers/look-mode.ts";
import { storedLook } from "../../shell/providers/settings-look.ts";
import type { ShellRuntime } from "../../shell/providers/runtime.tsx";

const waiting = (spaceId: string): string => `vyre.look.claim.${spaceId}`;

export function chooseClaimTheme(spaceId: string, mode: "light" | "dark"): void {
  const root = document.documentElement;
  let storage: Storage | null = null;
  try {
    storage = globalThis.localStorage ?? null;
  } catch { // standard-ok: a private window: the choice holds until the page is left
    storage = null;
  }
  try {
    storage?.setItem(waiting(spaceId), mode);
  } catch { // standard-ok: full or blocked: the page still turns, only Home will not know
  }
  createThemeController({
    personId: "",
    spaceId,
    spaceSkin: { [spaceId]: root.getAttribute("data-skin") ?? "" },
    prefersDark: globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false,
    storage,
    root: {
      setAttribute: (name, value) => root.setAttribute(name, value),
      setProperty: (name, value) => root.style.setProperty(name, value),
      removeProperty: (name) => root.style.removeProperty(name),
    },
  }).setMode(mode);
}

/** The choice made on the welcome becomes the person's own, once. A choice they already made stays. */
export function takeClaimLook(rt: Pick<ShellRuntime, "me" | "space" | "call">): void {
  let mode: string | null = null;
  try {
    mode = globalThis.localStorage?.getItem(waiting(rt.space.id)) ?? null;
    if (mode) globalThis.localStorage.removeItem(waiting(rt.space.id));
  } catch {
    return;
  }
  if ((mode === "light" || mode === "dark") && !storedLook(rt.me.id)) void chooseLook(rt, mode);
}
