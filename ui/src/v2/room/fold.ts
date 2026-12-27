// A working line that folds into "Worked 41 sec" leaves the reply lower than it was. That height stays under the saved reply and is eased away, so the chat above does not snap down.
// Call before a redraw; call what it returns after. With movement turned off nothing is eased.
export function holdFold(root: HTMLElement): () => void {
  // the computer chat draws .msg rows, the phone .ms; a saved answer names its agent either way
  const lines = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(".msg.live, .ms.live"));
  const agentOf = (row: HTMLElement): string | undefined => row.dataset["agent"] ?? row.dataset["by"];
  const answers = (phone: boolean, by: string | undefined): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(phone ? ".ms[data-k]:not(.live)" : ".msg[data-mk]")).filter((m) => (m.dataset["agent"] ?? m.dataset["k"]) === by);
  const folding = lines().filter((row) => row.querySelector(".run")).map((row) => {
    const [phone, by] = [row.dataset["agent"] === undefined, agentOf(row)];
    return { phone, by, was: row.offsetHeight, had: answers(phone, by).length };
  });
  if (!folding.length) return () => undefined;
  return () => {
    const view = root.ownerDocument.defaultView;
    if (!view || view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const still = lines().map(agentOf);
    for (const { phone, by, was, had } of folding) {
      if (still.includes(by)) continue;
      const now = answers(phone, by);
      const saved = now.length > had ? now.at(-1) : undefined;
      if (!saved || was <= saved.offsetHeight) continue;
      const under = parseFloat(view.getComputedStyle(saved).marginBottom) || 0;
      saved.animate([{ marginBottom: `${under + was - saved.offsetHeight}px` }, { marginBottom: `${under}px` }], { duration: 240, easing: "cubic-bezier(.2,.9,.3,1)" });
    }
  };
}
