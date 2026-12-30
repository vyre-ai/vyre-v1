// Home shows whole rows of tiles: what is left of the window under the last whole row goes under the last talks, so no tile is cut in half.

/** Room kept under the last row, inside the gap between two rows: the shadow of a tile. */
const UNDER = 12;

/** Where it stands on an unscrolled page. Not its box on the screen: that moves while the tiles come in. */
function topOf(el: HTMLElement): number {
  let y = 0;
  for (let at: HTMLElement | null = el; at; at = at.offsetParent as HTMLElement | null) y += at.offsetTop;
  return y;
}

export function fitRows(sg: HTMLElement, screen: number): void {
  const floor = sg.querySelector<HTMLElement>(".sg-floor");
  if (!floor) return;
  /* Even a very short transition on the floor makes the height read here the old one: none while we measure. */
  floor.style.transition = "none";
  sg.classList.remove("ideas-tight");
  measure(sg, floor, screen);
  void floor.offsetHeight;
  floor.style.removeProperty("transition");
}

function measure(sg: HTMLElement, floor: HTMLElement, screen: number): void {
  sg.style.removeProperty("--cut");
  if (!sg.classList.contains("whole") || !sg.querySelector(".x7-go button")) return;
  const end = topOf(floor) + floor.offsetHeight;
  const tiles = Array.from(sg.querySelectorAll<HTMLElement>(`.x7-screen[data-s="${screen}"] .x7-wg.p`)).map((el) => ({ top: topOf(el), bottom: topOf(el) + el.offsetHeight }));
  const cut = tiles.filter((t) => t.top < end && t.bottom > end).map((t) => t.top);
  if (!cut.length) return;
  const top = Math.min(...cut);
  const whole = tiles.filter((t) => t.bottom <= top).map((t) => t.bottom);
  /* not one row fits: a cut row is better than none */
  if (!whole.length) {
    /* the ideas card, closed, gives its room to the projects: it shrinks to its one line, and then we measure again */
    if (sg.classList.contains("ideas-tight") || !sg.querySelector(".ideas:not(.all) .id-top")) return;
    sg.classList.add("ideas-tight");
    return measure(sg, floor, screen);
  }
  sg.style.setProperty("--cut", `${Math.max(0, Math.floor(end - Math.max(...whole) - UNDER))}px`);
}
