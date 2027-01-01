// The one rule for anything that opens over the page: it opens with one motion, and Esc, a press anywhere else, its close button and the Back button all close it. A dialog also holds the keyboard while it is open. A screen marks the panel and writes nothing more.
//   <div data-closes> ... <button data-shut aria-label="Close">  closes by pressing its own close button
//   <div data-closes='[data-act="x"][aria-expanded="true"]'>     a menu with no button of its own: closes by pressing what opened it again
// The screen's own press handling does the closing, so its state and the picture never disagree.
import { picksAWord } from "./keys.ts";

const LAYER = "[data-closes]";
/** a panel a person thinks of as a place (a card, a sheet, a dialog): the Back button closes it before it leaves the page */
const BACKABLE = '[data-closes][role="dialog"]';

// a panel on a screen that is covered and set inert (the phone under a page it opened) is not open to anyone: no press, Esc or Back is its
const seen = (el: Element): boolean => el.getClientRects().length > 0 && !el.closest("[inert]");
const openOnes = (doc: Document, sel = LAYER): HTMLElement[] => Array.from(doc.querySelectorAll(sel) as ArrayLike<HTMLElement>).filter(seen);

function closer(layer: HTMLElement): HTMLElement | null {
  const named = layer.getAttribute("data-closes");
  return layer.querySelector<HTMLElement>("[data-shut]") ?? (named ? layer.ownerDocument.querySelector<HTMLElement>(named) : null);
}

function shut(layer: HTMLElement): boolean {
  const by = closer(layer);
  if (!by) return false;
  by.click();
  return true;
}

/** The close button every panel shows in its corner. `attrs` is the screen's own press, so pressing it closes the way the screen always does. Written by the caller: keep outside text out of it. */
export const shutButton = (attrs = ""): string =>
  `<button type="button" class="v2-shut" data-shut aria-label="Close" ${attrs}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;

/**
 * The one way a panel opens: a short rise and fade, a longer one for a sheet that sits on the bottom edge. It plays when a panel is new, never when a screen
 * draws an open one again, and the screen's own entry animation is turned off so the two never add up. Still for people who ask for less motion.
 */
function mover(win: Window, doc: Document): () => void {
  let open = new Set<string>();
  return () => {
    const now = new Set<string>();
    for (const el of openOnes(doc)) {
      const key = `${el.getAttribute("data-closes")}|${el.getAttribute("class")}|${el.getAttribute("aria-label")}`;
      now.add(key);
      el.style.animation = "none";
      if (open.has(key) || win.matchMedia("(prefers-reduced-motion: reduce)").matches) continue;
      const box = el.getBoundingClientRect();
      const sheet = box.bottom >= win.innerHeight - 1 && box.width >= win.innerWidth - 1 && box.top > 0;
      el.animate([{ opacity: 0, translate: sheet ? "0 40px" : "0 6px" }, { opacity: 1, translate: "0 0" }], { duration: 200, easing: "cubic-bezier(.3,.7,.2,1)" });
    }
    open = now;
  };
}

const CONTROL = "button, a[href], input, select, textarea, [tabindex], [data-act], [data-a]";
const TABBED = "button, a[href], input, select, textarea, summary, [tabindex], [contenteditable=true]";

/**
 * Where the keyboard is. A card, sheet or dialog takes the focus when it opens (the panel, not a field, so a phone keyboard stays down; a screen that
 * focused a field itself keeps it), Tab stays inside it, and closing it hands the focus back to what opened it, also after the screen drew that again.
 */
function keeper(win: Window, doc: Document): () => void {
  interface Back { el: HTMLElement; sel: string; nth: number }
  let from: Back | undefined;
  const stack: { key: string; back: Back | undefined }[] = [];
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel) as ArrayLike<HTMLElement>);
  const note = (at: Element | null | undefined): void => {
    const el = at?.closest<HTMLElement>(CONTROL);
    if (!el || el.closest(LAYER)) return;
    // the screen may draw the opener anew, so it is also remembered by what it is
    const sel = el.tagName.toLowerCase() + Array.from(el.attributes).filter((a) => a.name.startsWith("data-") || a.name === "aria-label").map((a) => `[${a.name}="${a.value.replace(/["\\\n]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"]`).join("");
    from = { el, sel, nth: all(sel).indexOf(el) };
  };
  win.addEventListener("click", (e) => note(e.target as Element | null), true);
  win.addEventListener("keydown", (e) => {
    note(doc.activeElement);
    if (e.key !== "Tab") return;
    const top = openOnes(doc, BACKABLE).at(-1);
    if (!top || top.getAttribute("aria-modal") !== "true") return;
    const stops = Array.from(top.querySelectorAll(TABBED) as ArrayLike<HTMLElement>).filter((el) => seen(el) && el.tabIndex >= 0 && !el.hasAttribute("disabled"));
    const i = stops.indexOf(doc.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? stops.at(-1) : undefined) : i < 0 || i === stops.length - 1 ? stops[0] : undefined;
    if (!next && stops.length) return;
    e.preventDefault();
    next?.focus();
  }, true);
  const take = (el: HTMLElement): void => {
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    el.style.outline = "none";
    el.focus({ preventScroll: true });
  };
  return () => {
    const open = openOnes(doc, BACKABLE);
    const keys = open.map((el) => `${el.getAttribute("data-closes")}|${el.getAttribute("aria-label")}`);
    let gone: Back | undefined;
    for (let i = stack.length - 1; i >= 0; i--) if (!keys.includes(stack[i]!.key)) gone = stack.splice(i, 1)[0]!.back ?? gone;
    for (const key of keys) if (!stack.some((x) => x.key === key)) stack.push({ key, back: from });
    // only a focus that would be lost is moved: one the screen or the person put somewhere stays
    const lost = !doc.activeElement || doc.activeElement === doc.body;
    const top = open.at(-1);
    if (gone && (lost || !top)) {
      const back = gone.el.isConnected ? gone.el : all(gone.sel)[gone.nth];
      if (lost && back) back.focus({ preventScroll: true });
    }
    if (top && !top.contains(doc.activeElement) && (!doc.activeElement || doc.activeElement === doc.body || !doc.activeElement.closest(LAYER))) take(top);
  };
}

const ONCE = ".pri, button[type=submit]";

const watched = new WeakSet<Document>();

/** Starts the rule on a page. Safe to call twice: the second call does nothing. */
export function watchLayers(doc: Document): void {
  const win = doc.defaultView;
  if (!win || watched.has(doc)) return;
  watched.add(doc);

  // the Enter that only picks a word (Japanese, Chinese input) is not a send or a save, on any screen
  win.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Enter" && picksAWord(e)) e.stopImmediatePropagation();
    },
    true,
  );

  // a double press on a main button acts once: nothing is sent, made or confirmed twice. Steppers and arrows are not main buttons
  win.addEventListener(
    "click",
    (e) => {
      if (e.detail < 2 || !(e.target as Element | null)?.closest?.(ONCE)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );

  // Esc closes the one on top, wherever the focus is. The screen has the key first: one it took, or a panel it already closed, is left alone
  let atEsc: HTMLElement | undefined;
  const isEsc = (e: KeyboardEvent): boolean => e.key === "Escape" && !e.isComposing;
  win.addEventListener(
    "keydown",
    (e) => {
      atEsc = isEsc(e) ? openOnes(doc).at(-1) : undefined;
    },
    true,
  );
  win.addEventListener("keydown", (e) => {
    const top = atEsc;
    atEsc = undefined;
    if (!top || !isEsc(e) || e.defaultPrevented || !top.isConnected || !seen(top)) return;
    if (shut(top)) e.preventDefault();
  });

  // a press outside closes it, and the press still does what it was aimed at
  let downInside: Element | null = null;
  win.addEventListener("pointerdown", (e) => (downInside = (e.target as Element | null)?.closest?.(LAYER) ?? null), true);
  let outside: HTMLElement[] = [];
  win.addEventListener(
    "click",
    (e) => {
      const t = e.target as Node;
      outside = openOnes(doc).filter((l) => {
        const by = closer(l);
        return !l.contains(t) && downInside !== l && !(by && by.contains(t));
      });
      downInside = null;
    },
    true,
  );
  // heard last, so the screen has had the press first: a layer it already closed or drew anew is left alone
  win.addEventListener("click", () => {
    for (const l of outside.splice(0)) if (l.isConnected && seen(l)) shut(l);
  });

  // Back closes the card or sheet before it leaves the page
  const history = win.history;
  let held = 0;
  let ours = false;
  const mine = (): number => (history.state as { v2layer?: number } | null)?.v2layer ?? 0;
  const count = (): void => {
    const n = openOnes(doc, BACKABLE).length;
    while (held < n) history.pushState({ ...(history.state as object | null), v2layer: ++held }, "");
    if (n >= held) return;
    held = n;
    // only our own step is taken back: a press that also went somewhere has a newer step on top, and keeps it
    if (mine() <= held) return;
    ours = true;
    history.go(held - mine());
  };
  const move = mover(win, doc);
  const keep = keeper(win, doc);
  new win.MutationObserver(() => { move(); count(); keep(); }).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-closes", "hidden", "class", "inert"] });
  win.addEventListener(
    "popstate",
    (e) => {
      if (ours) {
        ours = false;
        return e.stopImmediatePropagation();
      }
      if (mine() >= held) return;
      held = mine();
      const top = openOnes(doc, BACKABLE).at(-1);
      if (!top) return;
      e.stopImmediatePropagation();
      shut(top);
    },
    true,
  );
}
