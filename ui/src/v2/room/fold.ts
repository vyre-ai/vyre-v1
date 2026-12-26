// A working line that folds into "Worked 41 sec" leaves the reply lower than it was. That height stays under the saved reply and is eased away, so the chat above does not snap down.
// Call before a redraw; call what it returns after. With movement turned off nothing is eased.
export function holdFold(root: HTMLElement): () => void {
  // the computer chat draws .msg rows, the phone .ms; a saved answer names its agent either way
  const live = root.querySelector<HTMLElement>(".msg.live, .ms.live");
  if (!live?.querySelector(".run")) return () => undefined;
  const was = live.offsetHeight;
  const phone = live.dataset["agent"] === undefined;
  const by = live.dataset["agent"] ?? live.dataset["by"];
  const answers = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(phone ? ".ms[data-k]:not(.live)" : ".msg[data-mk]")).filter((m) => (m.dataset["agent"] ?? m.dataset["k"]) === by);
  const had = answers().length;
  return () => {
    const view = root.ownerDocument.defaultView;
    if (!view || root.querySelector(".msg.live, .ms.live") || view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const now = answers();
    const saved = now.length > had ? now.at(-1) : undefined;
    if (!saved || was <= saved.offsetHeight) return;
    const under = parseFloat(view.getComputedStyle(saved).marginBottom) || 0;
    saved.animate([{ marginBottom: `${under + was - saved.offsetHeight}px` }, { marginBottom: `${under}px` }], { duration: 240, easing: "cubic-bezier(.2,.9,.3,1)" });
  };
}
