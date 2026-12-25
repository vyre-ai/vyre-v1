// The page is drawn afresh on every change. This carries over what the person had in hand: the place of the keyboard, half-typed words and the cursor in them.
const PRESSED = "[data-ga],[data-bud],[data-lim],[data-addf],[data-w]";
const all = (el: HTMLElement): HTMLElement[] => Array.from(el.querySelectorAll<HTMLElement>(PRESSED));
/** A control is known by what it does; the second one that does the same is told apart by its number. */
function spots(controls: HTMLElement[]): string[] {
  const seen = new Map<string, number>();
  return controls.map((c) => {
    const does = JSON.stringify(Object.entries(c.dataset).sort());
    const n = (seen.get(does) ?? 0) + 1;
    seen.set(does, n);
    return `${does}${n}`;
  });
}
const typed = (c: HTMLElement): c is HTMLInputElement => c.tagName === "INPUT";

/** Call it before the page is drawn, and what it gives back after. */
export function keep(el: HTMLElement): () => void {
  const active = el.ownerDocument?.activeElement;
  // nothing drawn yet, or no browser (the tests that only read the markup)
  if (!active) return () => undefined;
  const old = all(el);
  const names = spots(old);
  const at = old.indexOf(active as HTMLElement);
  const words = new Map<string, string>();
  old.forEach((c, i) => {
    if (typed(c) && c.value !== c.defaultValue) words.set(names[i]!, c.value);
  });
  const held = at < 0 ? undefined : old[at]!;
  const cursor = held && typed(held) ? ([held.selectionStart, held.selectionEnd] as const) : undefined;
  return () => {
    const now = all(el);
    const fresh = spots(now);
    now.forEach((c, i) => {
      const had = words.get(fresh[i]!);
      if (had !== undefined && typed(c)) c.value = had;
    });
    if (at < 0) return;
    const same = fresh.indexOf(names[at]!);
    // what was pressed is gone (Show earlier, once all is shown): the keyboard goes on from the same place
    const next = same >= 0 ? now[same] : now[Math.min(at, now.length - 1)];
    next?.focus({ preventScroll: true });
    if (same >= 0 && cursor && next && typed(next)) next.setSelectionRange(cursor[0], cursor[1]);
  };
}
