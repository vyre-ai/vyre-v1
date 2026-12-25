// The Copy button on a code block: the code goes to the clipboard and the button says what happened, then goes back.
import type { SurfaceCtx } from "../surface.ts";

export function copyCode(b: HTMLElement, ctx: Pick<SurfaceCtx, "copy" | "later">): void {
  const text = b.parentElement?.querySelector("code")?.textContent ?? "";
  const say = (word: string): void => {
    b.textContent = word;
    ctx.later(1500, () => (b.textContent = "Copy"));
  };
  if (!ctx.copy) return say("Select it to copy");
  void ctx.copy(text).then(() => say("Copied"), () => say("Could not copy"));
}
