// The keyboard in a window that stands in front of everything (aria-modal="true"), said once for the whole app: it goes into the window when one opens, Tab stays inside while it is open, and it goes
// back to what opened the window when it closes. The screens here are drawn afresh on every change, so a control is found again by what it does and not by the element itself.
// A window that puts the keyboard somewhere itself (a field, a safe button) keeps its choice, and so does a menu or a small card opened above it.

const WINDOW = '[aria-modal="true"]';
const ABOVE = 'dialog,[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]';
const TAKES_KEYS = 'a[href],button,input,select,textarea,iframe,[tabindex],[contenteditable="true"]';

/** How to find a control again after a redraw. */
interface Mark {
  el: HTMLElement;
  tag: string;
  name: string;
}
interface Open {
  name: string;
  el: HTMLElement;
  /** What opened it. */
  from: Mark | null;
  /** What had the keyboard inside it last. */
  last: Mark | null;
}

const shown = (e: HTMLElement): boolean => e.getClientRects().length > 0;
const nameOf = (e: HTMLElement): string => JSON.stringify([Object.entries(e.dataset).sort(), e.id, e.getAttribute("aria-label")]);
const markOf = (e: HTMLElement): Mark => ({ el: e, tag: e.tagName, name: nameOf(e) });
const stops = (win: HTMLElement): HTMLElement[] =>
  Array.from(win.querySelectorAll<HTMLElement>(TAKES_KEYS)).filter((e) => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled && shown(e));

/** Watches the page until the answer is called. */
export function keepWindowFocus(doc: Document = document): () => void {
  let open: Open[] = [];
  /** The last control used outside every window, or in the window under a newer one. */
  let used: Mark | null = null;
  let tab: "" | "next" | "back" = "";
  let due = false;

  const windows = (): HTMLElement[] => Array.from(doc.querySelectorAll<HTMLElement>(WINDOW)).filter(shown);
  const again = (m: Mark | null, root: ParentNode): HTMLElement | null => {
    if (!m) return null;
    if (m.el.isConnected && root.contains(m.el)) return shown(m.el) ? m.el : null;
    return Array.from(root.querySelectorAll<HTMLElement>(m.tag)).find((e) => nameOf(e) === m.name && shown(e)) ?? null;
  };
  const give = (e: HTMLElement | null): void => void e?.focus({ preventScroll: true });
  const enter = (o: Open): void => {
    const had = again(o.last, o.el);
    if (had) return give(had);
    // the window itself, so its name is read out and no button is one stray Return away
    if (!o.el.hasAttribute("tabindex")) {
      o.el.tabIndex = -1;
      o.el.style.outline = "none";
    }
    give(o.el);
  };

  const look = (): void => {
    due = false;
    const now = windows();
    if (!now.length && !open.length) return;
    const before = open;
    const left = [...before];
    let fresh = false;
    open = now.map((el) => {
      const at = left.findIndex((o) => o.el === el || o.name === nameOf(el));
      if (at >= 0) return { ...left.splice(at, 1)[0]!, el };
      fresh = true;
      return { name: nameOf(el), el, from: used, last: null };
    });
    // one window that became another (a page inside it): the new one goes back to where the first came from
    const top = open.at(-1);
    const gone = left.at(-1);
    if (gone && fresh && top && open.length === before.length) top.from = gone.from;
    const active = doc.activeElement as HTMLElement | null;
    const lost = !active || active === doc.body;
    if (top) {
      if (top.el.contains(active) || (!lost && !fresh)) return;
      if (!lost && active.closest(ABOVE) && !active.closest(ABOVE)!.contains(top.el)) return;
      return enter(top);
    }
    if (gone && lost) give(again(left[0]!.from, doc));
  };
  // after the page is drawn and the window has put the keyboard where it wants it, and once for many changes
  const soon = (): void => {
    if (due) return;
    due = true;
    requestAnimationFrame(() => look());
  };

  const note = (target: EventTarget | null): void => {
    const e = target instanceof HTMLElement ? target.closest<HTMLElement>(TAKES_KEYS) : null;
    if (!e) return;
    const top = open.at(-1);
    if (top?.el.contains(e) && e !== top.el) top.last = markOf(e);
    // a menu's row is gone when the window closes: what opened the menu is still there
    if (e !== top?.el && !e.closest('[role="menu"],[role="listbox"]')) used = markOf(e);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Enter" || e.key === " ") note(e.target);
    if (e.key !== "Tab") return;
    tab = e.shiftKey ? "back" : "next";
    requestAnimationFrame(() => (tab = ""));
    // past the last control the browser goes to the page itself and says nothing, so the turn round is made before it moves
    const top = windows().at(-1);
    const at = doc.activeElement as HTMLElement | null;
    if (!top || (at && at !== doc.body && !top.contains(at))) return;
    const list = stops(top);
    const i = at ? list.indexOf(at) : -1;
    const edge = !at || at === doc.body || (e.shiftKey ? i === 0 || at === top : i >= 0 && i === list.length - 1);
    if (!edge) return;
    e.preventDefault();
    give((e.shiftKey ? list.at(-1) : list[0]) ?? top);
  };
  const onPress = (e: Event): void => note(e.target);
  const onFocus = (e: FocusEvent): void => {
    const at = e.target as HTMLElement;
    const top = windows().at(-1);
    if (top && tab && !top.contains(at)) {
      const card = at.closest(ABOVE);
      if (!card || card.contains(top)) {
        const list = stops(top);
        return give((tab === "back" ? list.at(-1) : list[0]) ?? top);
      }
    }
    if (top?.contains(at)) note(at);
  };

  const seen = new MutationObserver(soon);
  seen.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-modal"] });
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("pointerdown", onPress, true);
  doc.addEventListener("focusin", onFocus, true);
  return () => {
    seen.disconnect();
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("pointerdown", onPress, true);
    doc.removeEventListener("focusin", onFocus, true);
  };
}
