// The Hold bar: a button with data-hold answers only after it was held for that many seconds (mouse, finger, or Enter and
// Space). Letting go or sliding off starts over. A plain press does nothing.
export function holdBar(root: HTMLElement, later: (ms: number, fn: () => void) => () => void): () => void {
  let held: HTMLButtonElement | null = null;
  let cancel: (() => void) | null = null;
  const button = (e: Event): HTMLButtonElement | null => (e.target as Element | null)?.closest?.<HTMLButtonElement>("button[data-hold]") ?? null;
  const stop = (): void => {
    cancel?.();
    if (held) delete held.dataset["holding"];
    cancel = null;
    held = null;
  };
  const start = (b: HTMLButtonElement): void => {
    if (held || b.disabled) return;
    const seconds = Number(b.dataset["hold"]) || 1;
    held = b;
    b.style.setProperty("--hold", seconds + "s");
    b.dataset["holding"] = "1";
    cancel = later(seconds * 1000, () => {
      stop();
      if (!b.isConnected) return;
      b.dataset["done"] = "1";
      b.click();
      delete b.dataset["done"];
    });
  };
  const press = (e: PointerEvent): void => {
    const b = button(e);
    if (b && e.button === 0) start(b);
  };
  const out = (e: PointerEvent): void => {
    if (held && !held.contains(e.relatedTarget as Node | null)) stop();
  };
  // only the held button losing the cursor ends the hold: pressing it takes the cursor from the message box
  const left = (e: Event): void => {
    if (e.target === held) stop();
  };
  const key = (e: KeyboardEvent): void => {
    const b = button(e);
    if (!b || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    if (!e.repeat) start(b);
  };
  const click = (e: Event): void => {
    const b = button(e);
    if (!b || b.dataset["done"]) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const on: [string, EventListener][] = [
    ["pointerdown", press as EventListener], ["pointerup", stop], ["pointercancel", stop], ["pointerout", out as EventListener],
    ["keydown", key as EventListener], ["keyup", stop], ["focusout", left], ["click", click],
  ];
  for (const [n, f] of on) root.addEventListener(n, f, true);
  return () => {
    stop();
    for (const [n, f] of on) root.removeEventListener(n, f, true);
  };
}
