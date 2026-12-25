// The one place a plain-DOM screen listens for a right click (the React screens use ui/Menu itself).

/** Opens a screen's own menu on a right click. `open` returns false to leave the browser's own menu. Returns the way to stop listening. */
export function onRightClick(root: HTMLElement, open: (target: Element) => boolean): () => void {
  const listen = (e: MouseEvent): void => {
    if (e.target instanceof Element && open(e.target)) e.preventDefault();
  };
  root.addEventListener("contextmenu", listen);
  return () => root.removeEventListener("contextmenu", listen);
}
