// The thing shown large beside the chat, and the small picture on an offer card: each is the view screen itself, put into a place the drawing leaves alone.
import type { Surface, SurfaceCtx } from "../surface.ts";

export function createShown(root: HTMLElement, ctx: () => SurfaceCtx): { sync(): void; stop(): void } {
  const up = new Map<HTMLElement, Surface | null>();
  const drop = (el: HTMLElement): void => {
    up.get(el)?.unmount();
    up.delete(el);
  };
  return {
    sync() {
      for (const el of [...up.keys()]) if (!el.isConnected) drop(el);
      for (const place of Array.from(root.querySelectorAll<HTMLElement>("[data-shown], [data-mini]"))) {
        if (place.querySelector(":scope > [data-kept]")) continue;
        const mount = ctx().mountSurface;
        if (!mount) continue;
        const el = place.ownerDocument.createElement("div");
        el.setAttribute("data-kept", "");
        place.appendChild(el);
        // the host gives it its own data; a host that cannot leaves the name and the button
        up.set(el, mount("view", el, { ...ctx(), view: "file", id: place.dataset["shown"] ?? place.dataset["mini"] ?? "", ownBox: false, onAction: () => {} }));
      }
    },
    stop() {
      for (const el of [...up.keys()]) drop(el);
    },
  };
}
