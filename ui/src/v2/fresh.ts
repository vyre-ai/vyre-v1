// The line a clean start draws in the main chat: the agent starts clean below it. Its words are never shown; the screen leaves a space there and fades what stands above (fresh.css). The one thing it may carry to the screen is the name the chat had above it.

/** Only a line of Vyre's own counts: a person can type the same words. */
export const isFreshLine = (kind: string, body: string): boolean => kind === "system" && /^Fresh context\b/.test(body);

/** The name the older talk went by, said above it; "" when the line keeps none (modules/chat/handlers/fresh-context.ts writes it). */
export const nameAbove = (body: string): string => (body.startsWith("Fresh context. Above: ") ? body.slice("Fresh context. Above: ".length) : "");

/** The older talk at full strength once the person goes back to it: scrolling up, a press on it, or the up key (the screen calls light). A redraw keeps it so; the next fresh start fades it again. Call apply after every redraw. */
export function olderTalk(root: HTMLElement, scroller: string, signal?: AbortSignal): { apply(): void; light(): boolean } {
  let lit = "";
  const top = new WeakMap<Element, number>();
  const old = (): HTMLElement | null => root.querySelector<HTMLElement>(".fr-old");
  const key = (): string => {
    const gap = root.querySelector(".fr-old ~ .fr-gap");
    return gap?.getAttribute("data-mk") ?? gap?.getAttribute("data-fr") ?? "";
  };
  const apply = (): void => {
    old()?.classList.toggle("fr-lit", lit !== "" && lit === key());
    const sc = root.querySelector(scroller);
    if (sc) top.set(sc, sc.scrollTop);
  };
  const light = (): boolean => {
    const talk = old();
    if (!talk || talk.classList.contains("fr-lit") || !key()) return false;
    lit = key();
    talk.classList.add("fr-lit");
    return true;
  };
  root.addEventListener("click", (e) => {
    if (e.target instanceof Element && e.target.closest(".fr-old")) light();
  }, { capture: true, ...(signal ? { signal } : {}) });
  root.addEventListener("scroll", (e) => {
    const sc = e.target;
    if (!(sc instanceof Element) || !sc.matches(scroller)) return;
    const before = top.get(sc);
    top.set(sc, sc.scrollTop);
    // upwards and away from the end: a list that only got shorter is still at its end
    if (before !== undefined && sc.scrollTop < before - 1 && sc.scrollHeight - sc.scrollTop - sc.clientHeight > 24) light();
  }, { capture: true, passive: true, ...(signal ? { signal } : {}) });
  return { apply, light };
}
