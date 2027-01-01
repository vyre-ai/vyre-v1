// How emoji and hearts move, on the computer and the phone: once as a message arrives, and again when pressed. What was already there when a chat opens stays still.
import type { Move } from "./emoji.ts";

interface Motion {
  frames: Keyframe[];
  ms: number;
  /** the moment it stands still first, so the eye is there */
  wait: number;
}
const eased = (easing: string, frames: Keyframe[]): Keyframe[] => frames.map((f) => ({ ...f, easing }));
const MOTIONS: Record<Move, Motion> = {
  pop: { ms: 700, wait: 300, frames: eased("cubic-bezier(.3, 1.6, .5, 1)", [{ transform: "scale(.3) rotate(-25deg)" }, { transform: "none" }]) },
  glow: { ms: 900, wait: 300, frames: eased("ease-out", [{ filter: "brightness(2.4)", transform: "scale(.5)" }, { offset: 0.55, filter: "brightness(1.5)", transform: "scale(1.3)" }, { filter: "brightness(1)", transform: "scale(1)" }]) },
  beat: { ms: 900, wait: 400, frames: eased("ease-in-out", [{ transform: "scale(1)" }, { offset: 0.2, transform: "scale(1.35)" }, { offset: 0.38, transform: "scale(1)" }, { offset: 0.55, transform: "scale(1.35)" }, { transform: "scale(1)" }]) },
  bounce: { ms: 800, wait: 300, frames: eased("ease-in-out", [{ transform: "none" }, { offset: 0.3, transform: "translateY(-28%)" }, { offset: 0.55, transform: "scale(1.08, .92)" }, { offset: 0.75, transform: "translateY(-10%)" }, { transform: "none" }]) },
};
const HEART: Motion = { ms: 280, wait: 0, frames: eased("ease-out", [{ transform: "scale(.6)" }, { offset: 0.6, transform: "scale(1.25)" }, { transform: "scale(1)" }]) };

const still = (el: Element): boolean => !!el.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** `gone`: how much of it was already seen, in ms. */
function play(el: Element, m: Motion, wait: number, gone = 0): void {
  if (gone >= wait + m.ms || still(el)) return;
  for (const a of el.getAnimations()) a.cancel();
  const a = el.animate(m.frames, { duration: m.ms, delay: wait, fill: "backwards" });
  if (gone) a.currentTime = gone;
}
const motionOf = (el: Element): Motion => MOTIONS[(Object.keys(MOTIONS) as Move[]).find((k) => el.classList.contains(k)) ?? "pop"];

/** A press plays the movement once more, without the wait it has on arrival. */
export const moveAgain = (el: Element): void => play(el, motionOf(el), 0);

/** Words on their way stand in a row of their own until the server has them. */
const onItsWay = (mk: string): boolean => /^(?:unsent|first)-/.test(mk);
/** After this long, words that left the page did not arrive as a message. */
const LOST = 10_000;

/** Call it after each drawing. `chat` finds the messages in `root`; `thread` is the chat they are of, empty when none is known yet; `time` is the screen's clock. */
export function createMoves(root: Element, chat: string, time: () => number): (thread: string) => void {
  let at: string | null = null;
  let known = new Set<string>();
  let hearts = new Set<string>();
  let going: { mk: string; words: string; began: number }[] = [];
  return (thread) => {
    const rows = Array.from(root.querySelector(chat)?.querySelectorAll<HTMLElement>("[data-mk]") ?? [], (el) => ({ el, mk: el.dataset["mk"] ?? "" }));
    const opened = thread !== at;
    const here = new Set(rows.map((r) => r.mk));
    // older messages come in above what was there; only what stands below it has arrived
    const last = rows.map((r) => known.has(r.mk) && !onItsWay(r.mk)).lastIndexOf(true);
    const now = time();
    going = going.filter((g) => here.has(g.mk) || now - g.began < LOST);

    rows.forEach(({ el, mk }, i) => {
      if (known.has(mk) && !opened) return;
      const signs = Array.from(el.querySelectorAll(".big .rm-emo") as ArrayLike<Element>);
      if (!signs.length) return;
      const words = Array.from(signs, (s) => s.textContent).join("");
      // the same words, now as the message the server has: the movement goes on where it was
      const from = going.findIndex((g) => g.words === words && !here.has(g.mk));
      const began = from < 0 ? now : going.splice(from, 1)[0]!.began;
      if (from < 0 && (opened ? !mk.startsWith("first-") : i < last)) return;
      if (onItsWay(mk)) going.push({ mk, words, began });
      for (const s of signs) play(s, motionOf(s), motionOf(s).wait, now - began);
    });

    const given = new Set<string>();
    for (const { el, mk } of rows)
      for (const heart of Array.from(el.querySelectorAll(".rm-heart") as ArrayLike<Element>))
        for (const kind of ["on", "kept"]) {
          if (!heart.classList.contains(kind)) continue;
          given.add(`${kind} ${mk}`);
          const svg = heart.querySelector("svg");
          if (svg && !opened && known.has(mk) && !hearts.has(`${kind} ${mk}`)) play(svg, HEART, 0);
        }
    [at, known, hearts] = [thread, here, given];
  };
}
