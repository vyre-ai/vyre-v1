// Putting the slides on a television: the admin presses the button, types the four letters the TV shows, and can stop it. Words as in the approved drawing.
import type { SurfaceCtx } from "../surface.ts";
import type { View } from "./render.ts";

export interface PairHooks {
  ctx(): SurfaceCtx;
  v: View;
  /** Draw the slide and the foot again. */
  draw(): void;
  say(note: string): void;
  load(): Promise<void>;
}

const sentence = (e: unknown): string => (e as { sentence?: string } | null)?.sentence ?? "That did not work. Try again.";

/** Listens for the pairing presses inside `el`; returns how to stop. */
export function pairing(el: HTMLElement, h: PairHooks): () => void {
  const { v } = h;
  let busy = false;
  const open = (is: boolean): void => {
    v.pairing = is;
    v.typed = "";
    v.problem = "";
    if (is) v.adding = "";
    h.say("");
    h.draw();
    el.querySelector<HTMLElement>(is ? ".tvu input" : '[data-a="pair"]')?.focus({ preventScroll: true });
  };

  const letIn = async (code: string): Promise<void> => {
    busy = true;
    try {
      await h.ctx().data.act("tv.pair", { code });
      v.pairing = false;
      v.typed = "";
      v.problem = "";
      h.say("Your TV is on. It shows this and opens nothing.");
      await h.load();
    } catch (e) {
      v.problem = sentence(e);
      h.draw();
      el.querySelector<HTMLInputElement>(".tvu input")?.select();
    } finally {
      busy = false;
    }
  };

  const off = async (): Promise<void> => {
    try {
      for (const id of v.screens) await h.ctx().data.act("tv.stop", { id });
      h.say("The TV is off. It needs a new code to come back.");
    } catch (e) {
      h.say(sentence(e));
    }
    await h.load();
  };

  const click = (e: MouseEvent): void => {
    const a = (e.target as HTMLElement).closest<HTMLElement>("[data-a]")?.dataset["a"];
    if (a === "pair") open(true);
    else if (a === "nopair") open(false);
    else if (a === "off") void off();
  };
  const input = (e: Event): void => {
    const box = e.target as HTMLInputElement;
    if (!v.pairing || box.name !== "code") return;
    v.typed = box.value.trim().toUpperCase();
    if (v.typed.length === 4 && !busy) void letIn(v.typed);
  };
  const keys = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && v.pairing) open(false);
  };

  el.addEventListener("click", click);
  el.addEventListener("input", input);
  el.addEventListener("keydown", keys);
  return () => {
    el.removeEventListener("click", click);
    el.removeEventListener("input", input);
    el.removeEventListener("keydown", keys);
  };
}
