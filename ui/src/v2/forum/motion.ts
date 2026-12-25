// How the Forum moves. It looks where every row stood, lets the page be redrawn, and then carries each row from there to where it is now.
// The page is already right when a movement starts, so nothing waits for one and any press goes through. With "reduce motion" things only fade.

/** The app's own curve and times (tokens.css: --ease-out, --t-base, --t-slow). */
const EASE = "cubic-bezier(0.3, 0.7, 0.2, 1)";
const BASE = 200;
const TURN = 300;
const POP = "cubic-bezier(0.3, 1.5, 0.5, 1)";

interface Spot {
  top: number;
  bottom: number;
}
export interface Before {
  spots: Map<string, Spot>;
  /** the row the person is reading: the first one in sight */
  anchor: string;
  scrolled: boolean;
}

const still = (el: Element): boolean =>
  !!el.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches;
const rows = (body: Element): HTMLElement[] => Array.from(body.querySelectorAll<HTMLElement>("[data-key]"));
const spot = (el: Element): Spot => {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom };
};

export function measure(scroller: HTMLElement, body: Element): Before {
  const view = spot(scroller);
  const spots = new Map<string, Spot>();
  let anchor = "";
  for (const el of rows(body)) {
    const s = spot(el);
    spots.set(el.dataset["key"]!, s);
    if (!anchor && el.dataset["key"]!.startsWith("p:") && s.bottom > view.top + 1) anchor = el.dataset["key"]!;
  }
  // a movement still running was measured where it had got to, so the next one carries on from there
  for (const a of body.getAnimations?.({ subtree: true }) ?? []) if (a.id === "vf") a.cancel();
  return { spots, anchor, scrolled: scroller.scrollTop > 0 };
}

const play = (el: Element, frames: Keyframe[], duration: number, easing = EASE): void => {
  const a = el.animate(frames, { duration, easing });
  a.id = "vf";
};

export interface Settle {
  /** the page changed to another (a post opened or closed): the post pressed travels, the rest fades in around it */
  turn?: string;
  /** a row that is the same thing as one that stood elsewhere under another key (your own post, once saved) */
  same?: Map<string, string>;
}

export function settle(scroller: HTMLElement, body: Element, before: Before, o: Settle = {}): void {
  const calm = still(body);
  // what you are reading stays where it is when something is added above it
  if (!o.turn && before.scrolled && before.anchor) {
    const el = body.querySelector(`[data-key="${CSS.escape(before.anchor)}"]`);
    if (el) scroller.scrollTop += spot(el).top - before.spots.get(before.anchor)!.top;
  }
  const view = spot(scroller);
  const seen = (s: Spot): boolean => s.bottom > view.top && s.top < view.bottom;
  const moved = new Map<Element, number>();
  const fresh = new Set<Element>();
  for (const el of rows(body)) {
    const key = el.dataset["key"]!;
    const was = before.spots.get(o.same?.get(key) ?? key);
    const now = spot(el);
    let carried = 0;
    let inside = false;
    for (let p = el.parentElement; p && p !== body; p = p.parentElement) {
      carried += moved.get(p) ?? 0;
      inside ||= fresh.has(p);
    }
    if (inside) continue;
    if (!was) {
      // on another page only the rows around the travelling one fade in, not the whole card it is in
      if (o.turn && el.querySelector(`[data-key="${CSS.escape(o.turn)}"]`)) continue;
      fresh.add(el);
      if (seen(now))
        play(
          el,
          calm || o.turn
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [
                { opacity: 0, transform: "translateY(-8px)" },
                { opacity: 1, transform: "none" },
              ],
          o.turn ? TURN : BASE,
        );
      continue;
    }
    if (o.turn && key !== o.turn) {
      if (!el.querySelector(`[data-key="${CSS.escape(o.turn)}"]`) && seen(now))
        play(el, [{ opacity: 0 }, { opacity: 1 }], TURN);
      continue;
    }
    const by = was.top - now.top - carried;
    if (calm || Math.abs(by) < 1 || !(seen(now) || seen(was))) continue;
    moved.set(el, by);
    play(el, [{ transform: `translateY(${by}px)` }, { transform: "none" }], o.turn ? TURN : BASE);
  }
  if (o.turn && !calm) grow(body, before, o.turn);
}

/** The card the post is now on opens out of the place the post had. */
function grow(body: Element, before: Before, key: string): void {
  const was = before.spots.get(key);
  const card = body.querySelector(`[data-key="${CSS.escape(key)}"]`)?.closest(".f-pt");
  if (!was || !card) return;
  const now = spot(card);
  const top = Math.max(0, was.top - now.top);
  const bottom = Math.max(0, now.bottom - was.bottom);
  play(
    card,
    [{ clipPath: `inset(${top}px 0 ${bottom}px 0 round 26px)` }, { clipPath: "inset(0 0 0 0 round 26px)" }],
    TURN,
  );
}

/** The heart fills, or lets go. */
export function beat(heart: Element | null, on: boolean): void {
  if (!heart) return;
  if (still(heart)) play(heart, [{ opacity: 0.3 }, { opacity: 1 }], BASE);
  else
    play(
      heart,
      on
        ? [{ transform: "scale(0.6)" }, { transform: "scale(1.3)", offset: 0.6 }, { transform: "scale(1)" }]
        : [{ transform: "scale(0.82)" }, { transform: "scale(1)" }],
      on ? 360 : 160,
      POP,
    );
}

/** Your own words rise out of the box into their place in the list. */
export function rise(row: Element | null, from: Element): void {
  if (!row || still(row)) return;
  const by = from.getBoundingClientRect().top - row.getBoundingClientRect().top;
  // no further than a screen: a post far down the list only needs to be seen coming from below
  play(
    row,
    [
      { opacity: 0.2, transform: `translateY(${Math.min(by, 420)}px)` },
      { opacity: 1, transform: "none" },
    ],
    TURN,
  );
}
