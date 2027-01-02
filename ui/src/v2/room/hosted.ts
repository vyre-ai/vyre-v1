// The chat's Activity panel drawn in a place the host gives, beside the chat instead of inside it.
import { morph } from "../morph.ts";
import type { SideHost, SurfaceCtx } from "../surface.ts";
import { createShown } from "./shown.ts";
import { materialize } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Faces = Parameters<typeof materialize>[2];

export function createHosted(doc: Document, ctx: () => SurfaceCtx, panel: () => VNode | null, faces: Faces, press: (e: Event) => void, title: () => string = () => ""): { el(): HTMLElement | null; take(side: SideHost | null): void; draw(): void; leave(): void } {
  let host: HTMLElement | null = null;
  let shown: { sync(): void; stop(): void } | null = null;
  let named: SideHost | null = null;
  const leave = (): void => {
    host?.removeEventListener("click", press);
    shown?.stop();
    shown = null;
    host?.replaceChildren();
    host = null;
  };
  return {
    el: () => host,
    take(side) {
      named = side;
      if ((side?.el ?? null) === host) return;
      leave();
      if (!side) return;
      host = side.el;
      host.addEventListener("click", press);
      shown = createShown(host, ctx);
    },
    draw() {
      if (!host) return;
      const tree = panel();
      const next = doc.createDocumentFragment();
      if (tree) next.appendChild(materialize(doc, tree, faces));
      morph(host, next);
      shown?.sync();
      named?.name?.(title());
    },
    leave,
  };
}
