// "Share it" on the file page: the one Share window. Also the line that says what happened, with Undo where it can be taken back.
import { openShare } from "../share/index.ts";
import type { SurfaceCtx } from "../surface.ts";

export function fileShare(o: { el: HTMLElement; ctx(): SurfaceCtx }): { open(id: string, name: string): void; say(text: string, back?: () => Promise<string>): void; close(): void } {
  const doc = o.el.ownerDocument;
  const line = doc.createElement("p");
  line.className = "shn";
  line.setAttribute("role", "status");
  let window_: { close(): void } | null = null;
  const say = (text: string, back?: () => Promise<string>): void => {
    line.textContent = text;
    if (back) {
      const undo = doc.createElement("button");
      undo.className = "w";
      undo.textContent = "Undo";
      undo.addEventListener("click", () => {
        void back()
          .catch((e: unknown) => (e instanceof Error && e.message ? e.message : "That did not work."))
          .then((said) => say(said));
      });
      line.append(" ", undo);
    }
    o.el.prepend(line);
  };
  return {
    say,
    open(id, name) {
      window_?.close();
      line.remove();
      window_ = openShare({
        host: o.el.parentElement ?? o.el,
        ctx: o.ctx,
        what: { resource: { type: "file", id }, name, link: `${location.origin}/v2/w/file/${encodeURIComponent(id)}` },
        said: say,
        closed: () => {
          window_ = null;
        },
      });
    },
    close() {
      window_?.close();
      line.remove();
    },
  };
}
