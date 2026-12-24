// A win (design part 21): when a number with a goal goes up, its colour takes the whole screen for five seconds, then the slide shows the new figure.
// It is worked out from two answers of the same slide, so it carries nothing a slide does not: no name of a customer, ever.
import { esc } from "../esc.ts";
import { figure } from "../dashboard/model.ts";
import { deepOf, dress, keeperFace, nameOf, toGo } from "./slides.ts";
import type { Slide } from "./queries.ts";

type Later = (ms: number, fn: () => void) => () => void;

const SHOWN_MS = 5_000;
const LEAVES_MS = 600;

const written = (s: Slide): string => JSON.stringify({ ...s, figure: s.figure?.periodName });

/** The first slide that went up since the last answer, or none. */
export function won(before: readonly Slide[], after: readonly Slide[]): Slide | null {
  return (
    after.find((now) => {
      const was = before.find((s) => s.id === now.id);
      if (now.kind !== "number" || now.goal === undefined || !was?.figure?.known || !now.figure?.known) return false;
      return written(was) === written(now) && (now.figure.value ?? 0) > (was.figure.value ?? 0);
    }) ?? null
  );
}

export function winHtml(s: Slide): string {
  const f = s.figure!;
  const when = f.periodName ? ` ${f.periodName.charAt(0).toLowerCase()}${f.periodName.slice(1)}` : "";
  return `${keeperFace(s)}<h1>${esc(nameOf(s))} went up.<span>${esc(`Now ${figure(f.value ?? 0, f.currency)}${when}. ${toGo(s)}`)}</span></h1>`;
}

/** Cover the stage with the win. `over` runs once it has left. Returns how to take it away at once. */
export function celebrate(stage: HTMLElement, slide: Slide, later: Later, over: () => void): () => void {
  const cover = document.createElement("div");
  cover.className = "win";
  cover.setAttribute("role", "status");
  cover.style.background = deepOf(slide);
  cover.innerHTML = winHtml(slide); // standard-ok: winHtml() puts every value through esc()
  dress(cover);
  stage.append(cover);
  let stop = later(SHOWN_MS, () => {
    cover.classList.add("bye");
    stop = later(LEAVES_MS, () => {
      cover.remove();
      Array.from(stage.querySelectorAll(".sc:not(.out) .pl i.on")).at(-1)?.classList.add("new");
      over();
    });
  });
  return () => {
    stop();
    cover.remove();
  };
}
