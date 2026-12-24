// The big screen: one slide fades in over the last, and it can be lifted out to fill the display.
import { dress, slideHtml, tintOf } from "./slides.ts";
import type { When } from "./slides.ts";
import type { Slide } from "./queries.ts";

type Later = (ms: number, fn: () => void) => () => void;

/** Put a slide (or, with none, these words) on the stage. `quiet` swaps it with no movement. */
export function paint(stage: HTMLElement, slide: Slide | null, words: string, w: When, quiet: boolean, later: Later): void {
  if (slide) stage.style.setProperty("--tc", tintOf(slide));
  else stage.style.removeProperty("--tc");
  const next = document.createElement("div");
  next.className = `sc${quiet ? "" : " in"} s-${slide ? slide.kind : "add"}`;
  next.innerHTML = slide ? slideHtml(slide, w) : words; // standard-ok: slideHtml() and askHtml() put every value through esc()
  dress(next);
  const old = Array.from(stage.querySelectorAll<HTMLElement>(".sc"));
  stage.append(next);
  for (const o of old) {
    if (quiet) o.remove();
    else {
      o.classList.remove("in");
      o.classList.add("out");
      later(520, () => o.remove());
    }
  }
}

/** Lift the stage out of the window, then ask for the whole display. Where that is refused, the window is filled. Returns how to put it back. */
export function lift(stage: HTMLElement, theme: string, pressed: () => void): () => void {
  const hole = document.createComment("tv");
  const cover = document.createElement("div");
  cover.className = `v2 v2-tv lift${theme === "dark" ? " dark" : ""}`;
  cover.dataset["theme"] = theme;
  stage.before(hole);
  document.body.append(cover);
  cover.append(stage);
  stage.classList.add("max");
  cover.addEventListener("click", pressed);
  const changed = (): void => {
    if (!document.fullscreenElement) pressed();
  };
  let over = false;
  cover.requestFullscreen?.().then(
    () => {
      if (!over) document.addEventListener("fullscreenchange", changed);
    },
    () => {}, // the window is filled instead
  );
  return () => {
    over = true;
    document.removeEventListener("fullscreenchange", changed);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); // standard-ok: it rejects only when full screen is already left, and nothing is left to do
    stage.classList.remove("max");
    if (hole.isConnected) hole.replaceWith(stage);
    cover.remove();
  };
}

/** Mark which slide is up in the list on the left, without rebuilding it, so focus stays. */
export function mark(el: HTMLElement, on: string | undefined): void {
  for (const t of Array.from(el.querySelectorAll<HTMLElement>(".th"))) {
    const is = t.dataset["id"] === on;
    t.classList.toggle("on", is);
    t.querySelector(".tb")?.setAttribute("aria-pressed", String(is));
    const list = t.parentElement;
    if (!is || !list) continue;
    if (t.offsetTop < list.scrollTop) list.scrollTop = t.offsetTop - 6;
    else if (t.offsetTop + t.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = t.offsetTop + t.offsetHeight - list.clientHeight + 6;
    if (t.offsetLeft < list.scrollLeft || t.offsetLeft + t.offsetWidth > list.scrollLeft + list.clientWidth) list.scrollLeft = t.offsetLeft - 20;
  }
}
