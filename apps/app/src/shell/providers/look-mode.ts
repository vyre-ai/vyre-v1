// Light, dark or like the computer, chosen from the menu under the person's picture. It is the same setting Settings > Appearance writes (appearance.look), so there is one choice. It paints at once, this device
// keeps it (settings-look.ts, read again by startup/boot.ts before the first frame), and the window follows the computer and other windows.
import { LOOK_KEY, lookFrom } from "../../places/settings/look.ts";
import type { Look, LookMode } from "../../places/settings/look.ts";
import { explicitSkin, lookApplier, restoreLook, storedLook } from "./settings-look.ts";
import type { ShellRuntime } from "./runtime.tsx";

type Rt = Pick<ShellRuntime, "me" | "space" | "call">;

/** What the menu reads to mark the chosen sign. */
function mark(mode: LookMode): void {
  (globalThis as { document?: Document }).document?.documentElement.setAttribute("data-look", mode);
}

/** What became of a choice: saved to the Space too, or only kept on this device. */
export type Saved = "saved" | "kept-here";
let saves: Promise<unknown> = Promise.resolve();
let latest = 0;

export function chooseLook(rt: Rt, chosen: LookMode | Partial<Look>): Promise<Saved> {
  // a mode from the menu, or one of the other choices from Settings > Appearance; lookFrom holds each to what is allowed
  const change: Partial<Look> = typeof chosen === "string" ? { mode: chosen } : chosen;
  const put = (look: Look): Look => lookFrom({ ...look, ...change });
  const here = put(restoreLook(rt.me.id));
  lookApplier(rt, here).apply(here);
  mark(here.mode);
  const mine = ++latest;
  // one save after another, so two quick presses end on the second. The Space's copy is read first: skins picked on another device stay.
  const save = saves.then(async () => {
    const got = (await rt.call("settings.get", { key: LOOK_KEY })) as { row?: { value?: unknown } } | undefined;
    const next = put(got?.row?.value ? lookFrom(got.row.value) : here);
    await rt.call("settings.set", { key: LOOK_KEY, value: next });
    if (mine === latest) lookApplier(rt, next).apply(next);
  });
  // A failed save is not shown: the device already shows and keeps the choice. Only the copy that follows the person to other devices is missing, and the next press writes it.
  const outcome: Promise<Saved> = save.then(
    () => "saved",
    () => "kept-here",
  );
  saves = outcome;
  return outcome;
}

let stop: (() => void) | null = null;

/** Repaint when the computer changes between light and dark, or another window makes a choice. One set of listeners per window. */
export function followLook(rt: Pick<Rt, "me" | "space">): void {
  stop?.();
  stop = null;
  const again = (): void => {
    const look = storedLook(rt.me.id);
    if (!look) return;
    const search = (globalThis as { location?: { search?: string } }).location?.search ?? "";
    lookApplier(rt, look).apply(look, { skin: explicitSkin(search) === null });
    mark(look.mode);
  };
  const saved = storedLook(rt.me.id);
  if (saved) mark(saved.mode);
  const query = globalThis.matchMedia?.("(prefers-color-scheme: dark)");
  const other = (e: { key: string | null }): void => {
    if (e.key === `vyre.look.${rt.me.id}`) again();
  };
  query?.addEventListener?.("change", again);
  globalThis.addEventListener?.("storage", other);
  stop = () => {
    query?.removeEventListener?.("change", again);
    globalThis.removeEventListener?.("storage", other);
  };
}
