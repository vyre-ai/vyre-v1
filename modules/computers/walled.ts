// Agent computers and agent browsers behind the Space setting that limits what AI can reach on the internet.
import type { SpaceBrowser } from "./sbrowser/port.ts";

export const NO_BROWSER_LINE =
  "This Space limits what AI can reach on the internet, so agent computers and browsers are off. An admin can change it in the Console under AI, Internet access.";
let spaceOpen: (() => boolean) | undefined;
/** The Space's own setting, for computers on a joined machine: their host there does not know it, so the Space refuses before it asks. */
export function bindSpaceInternet(f: (() => boolean) | undefined): void {
  spaceOpen = f;
}
export const spaceIsOpen = (): boolean => !spaceOpen || spaceOpen();
export const assertSpaceOpen = (): void => assertOpen(spaceOpen);
export function assertOpen(internetOpen?: () => boolean): void {
  if (internetOpen && !internetOpen()) throw Object.assign(new Error(NO_BROWSER_LINE), { code: "unavailable" });
}

/** The Space browser behind the internet setting: what would load a page is refused, and that profile's browser is stopped. A throwaway page with no network (pageTool) still works. */
export function walledBrowser(sb: SpaceBrowser, internetOpen?: () => boolean): SpaceBrowser {
  if (!internetOpen) return sb;
  const guard = <A, R>(id: (a: A) => string, run: (a: A) => Promise<R>) => async (a: A): Promise<R> => {
    if (!internetOpen()) {
      // the refusal is what the caller hears, also when stopping the browser fails
      try {
        await sb.stop(id(a));
      } finally {
        assertOpen(internetOpen);
      }
    }
    return run(a);
  };
  const byProfile = (a: { profileId: string }): string => a.profileId;
  return {
    ...sb,
    tool: guard(byProfile, (a: Parameters<SpaceBrowser["tool"]>[0]) => sb.tool(a)),
    stream: guard(byProfile, (a: Parameters<SpaceBrowser["stream"]>[0]) => sb.stream(a)),
    takeover: guard(byProfile, (a: Parameters<SpaceBrowser["takeover"]>[0]) => sb.takeover(a)),
    sessions: guard((id: string) => id, (id) => sb.sessions(id)),
    ...(sb.warm ? { warm: guard(byProfile, (a: { profileId: string }) => sb.warm!(a)) } : {}),
    ...(sb.cdpTicket ? { cdpTicket: guard(byProfile, (a: { profileId: string; wsBase: string }) => sb.cdpTicket!(a)) } : {}),
  };
}
