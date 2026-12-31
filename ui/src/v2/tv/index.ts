// The company's TV: a slideshow. The slides stand on the left, the screen is on the right, and it moves on by itself.
// Ported from the approved drawing (design part 21). Every figure comes from tv.show; only who manages the company changes the slides.
import type { Surface, SurfaceCtx } from "../surface.ts";
import { SECONDS, askHtml, fillStrip, footHtml, frameHtml, stateHtml } from "./render.ts";
import type { View } from "./render.ts";
import { clock, longDay, nameOf, type When } from "./slides.ts";
import { lift, mark, paint } from "./stage.ts";
import { celebrate, won } from "./win.ts";
import { drag } from "./drag.ts";
import { pairing } from "./pair.ts";
import { editing } from "./edit.ts";
import { read } from "./say.ts";
import { apply } from "./apply.ts";
import type { Show, Slide } from "./queries.ts";

export type { Queries } from "./queries.ts";

const TICK = 15_000;
/** Figures change while a TV stays on for days, so they are asked again this often, in ticks. */
const AGAIN = 20;
/** A slide somebody just changed stays a little longer. */
const HELD = 25;

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first;
  let alive = true;
  let state: "loading" | "failed" | "refused" | "ready" = "loading";
  /** When the figures on screen were last answered, and whether asking again has failed since. */
  let fresh = 0;
  let old = false;
  let place = "";
  let asked = 0;
  let seen = "";
  /** The names of every number there is, for a sentence that asks for one. */
  let numbers: string[] = [];
  let held = 0;
  let ticks = 0;
  let undo: (() => Promise<void>) | null = null;
  let stopWait: () => void = () => {};
  let stopNote: () => void = () => {};
  let stopTick: () => void = () => {};
  let unwatch: () => void = () => {};
  let small: (() => void) | null = null;
  let stage: HTMLElement | null = null;
  /** Takes a win away; null when none is up. */
  let winning: (() => void) | null = null;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // somebody who asked for less movement starts it themselves
  const v: View = { slides: [], canChange: false, today: "", i: 0, paused: still, adding: "", note: "", canUndo: false, screens: [], pairing: false, typed: "", problem: "" };

  const when = (): When => ({ now: ctx.now(), today: v.today });
  const current = (): Slide | null => (v.adding ? null : (v.slides[v.i] ?? null));
  const $ = <T extends HTMLElement = HTMLElement>(sel: string): T | null => el.querySelector<T>(sel);

  /** Keep the slide up for its time, then go to the next. */
  const arm = (): void => {
    stopWait();
    const bar = $(".tvu .go i");
    const runs = state === "ready" && !winning && !v.paused && !v.adding && !v.pairing && v.slides.length > 1;
    const wait = Math.max(v.slides[v.i]?.seconds ?? SECONDS, held);
    if (bar) {
      bar.style.animation = "none";
      if (runs) {
        void bar.offsetWidth;
        bar.style.animation = `tvg ${wait}s linear forwards`;
      }
    }
    if (!runs) return;
    stopWait = ctx.later(wait * 1000, () => {
      held = 0;
      if (document.hidden) arm();
      else step(1);
    });
  };

  const foot = (): void => {
    const under = $(".tvu");
    if (!under) return;
    const focused = (document.activeElement as HTMLElement | null)?.closest?.<HTMLElement>(".tvu [data-a]")?.dataset["a"];
    v.canUndo = undo !== null;
    v.box = ctx.ownBox === true;
    under.innerHTML = footHtml(v); // standard-ok: footHtml() puts every value through esc()
    if (focused) under.querySelector<HTMLElement>(`[data-a="${focused}"]`)?.focus({ preventScroll: true });
  };

  const show = (quiet = false): void => {
    if (!stage) return;
    paint(stage, current(), current() ? "" : askHtml(v), when(), quiet || still, ctx.later);
    mark(el, v.adding ? "add" : v.slides[v.i]?.id);
  };

  const age = (): void => {
    const note = stage?.querySelector("header span");
    if (note) note.textContent = old ? `Figures from ${clock(fresh)}` : "";
  };

  const redraw = (): void => {
    if (!alive) return;
    el.classList.add("v2-tv");
    el.classList.toggle("dark", ctx.theme === "dark");
    if (state !== "ready") {
      small?.();
      small = null;
      stage = null;
      el.innerHTML = stateHtml(state); // standard-ok: fixed words only
      winning?.();
      winning = null;
      return;
    }
    if (!stage) {
      el.innerHTML = frameHtml(place, clock(ctx.now())); // standard-ok: frameHtml() puts every value through esc()
      stage = $(".stg");
    }
    age();
    const list = $(".str");
    // the list waits while a slide is held; letting go draws it again
    if (list && !dragging.holding()) {
      const focused = (document.activeElement as HTMLElement | null)?.closest?.<HTMLElement>(".str [data-a]");
      const back = focused ? `[data-a="${focused.dataset["a"]}"][data-k="${CSS.escape(focused.dataset["k"] ?? "")}"]` : "";
      list.classList.toggle("can", v.canChange);
      fillStrip(list, v, when());
      if (back) list.querySelector<HTMLElement>(back)?.focus({ preventScroll: true });
    }
    show(true);
    foot();
    arm();
  };

  const load = async (force = false): Promise<void> => {
    const mine = ++asked;
    try {
      const [got, space, known] = await Promise.all([ctx.data.get("tv.show", {}), ctx.data.get("session.space", {}).catch(() => null), ctx.data.get("numbers.list", {}).catch(() => null)]);
      if (mine !== asked || !alive) return;
      numbers = (known as string[] | null) ?? numbers;
      const answer = got as Show | null;
      if (!answer) throw new Error("no answer");
      fresh = ctx.now();
      old = false;
      age();
      const own = (space as { kind?: string } | null)?.kind === "personal";
      const name = own ? "Personal TV" : (space as { name?: string } | null)?.name ?? "";
      if (own) ctx.onAction({ type: "title", title: name });
      const next = JSON.stringify([answer, name]);
      if (next === seen && !force && state === "ready") return;
      seen = next;
      const hit = state === "ready" && !winning ? won(v.slides, answer.slides) : null;
      const id = v.slides[v.i]?.id;
      place = name;
      v.slides = answer.slides;
      v.today = answer.today;
      v.canChange = answer.canChange;
      v.screens = answer.screens ?? [];
      const at = v.slides.findIndex((s) => s.id === id);
      v.i = at >= 0 ? at : Math.max(0, Math.min(v.i, v.slides.length - 1));
      if (!v.canChange) v.adding = "";
      state = "ready";
      const head = $(".stg header b");
      if (head) head.textContent = place;
      redraw();
      if (hit) party(hit);
    } catch (e) {
      if (mine !== asked || !alive) return;
      const code = (e as { code?: unknown } | null)?.code;
      if (typeof code === "string" && /^(permission|auth)\./.test(code)) {
        // no longer allowed to see them, so they do not stay up
        v.slides = [];
        v.adding = "";
        state = "refused";
      } else if (state === "ready") {
        // a screen that already shows slides keeps them, says how old they are, and asks again later
        old = true;
        return age();
      } else state = "failed";
      redraw();
    }
  };

  /** A win: its own slide comes up, the win covers it, and the slideshow waits until it has left. */
  const party = (slide: Slide): void => {
    if (!stage || winning) return;
    go(v.slides.findIndex((s) => s.id === slide.id));
    stopWait();
    winning = celebrate(stage, slide, ctx.later, () => {
      winning = null;
      arm();
    });
  };

  const tick = (): void => {
    stopTick = ctx.later(TICK, () => {
      if (!alive) return;
      const now = ctx.now();
      for (const root of [el, stage]) {
        for (const t of Array.from(root?.querySelectorAll("header time, [data-clock]") ?? [])) t.textContent = clock(now);
        for (const t of Array.from(root?.querySelectorAll("[data-day]") ?? [])) t.textContent = longDay(now);
      }
      if (++ticks % AGAIN === 0 && state !== "loading") void load();
      tick();
    });
  };

  const go = (i: number): void => {
    if (!v.slides.length) return;
    v.i = (i + v.slides.length) % v.slides.length;
    [v.adding, v.pairing] = ["", false];
    show();
    foot();
    arm();
  };
  const step = (d: number): void => go(v.i + d);

  const say = (note: string, back: (() => Promise<void>) | null = null): void => {
    stopNote();
    v.note = note;
    undo = back;
    foot();
    arm();
    if (note) stopNote = ctx.later(9000, () => say(""));
  };
  const failed = (e: unknown): void => {
    say((e as { sentence?: string } | null)?.sentence ?? "That did not work. Try again.");
    redraw();
  };

  const { moveTo, removeOne, addOne } = editing({ ctx: () => ctx, v, say, failed, redraw, load: (force) => load(force), go, hold: () => (held = HELD) });

  const shrink = (): void => {
    if (!small) return;
    small();
    small = null;
    $('[data-a="full"]')?.focus({ preventScroll: true });
  };

  const press = (a: string, key: string): void => {
    if (a === "go") {
      held = 0;
      if (v.note) say("");
      go(v.slides.findIndex((s) => s.id === key));
    } else if (a === "prev" || a === "next") {
      held = 0;
      step(a === "next" ? 1 : -1);
    } else if (a === "pause") {
      v.paused = !v.paused;
      foot();
      arm();
    } else if (a === "add" || a === "noadd") {
      [v.adding, v.pairing] = [a === "add" ? "choose" : "", false];
      say("");
      show();
    } else if (a === "add-clock") void addOne({ kind: "clock" });
    else if (a === "add-message") {
      v.adding = "message";
      say("");
      show();
      $(".tvu input")?.focus();
    } else if (a === "del") void removeOne(key);
    else if (a === "undo") {
      const back = undo;
      if (!back) return;
      say("");
      back().then(() => load(), failed);
    } else if (a === "full") {
      if (!stage || small) return;
      v.adding = "";
      show(true);
      foot();
      arm();
      small = lift(stage, ctx.theme, shrink);
    } else if (a === "win") {
      const slide = v.slides.find((s) => s.kind === "number" && s.goal !== undefined && s.figure?.known);
      if (slide) party(slide);
    } else if (a === "retry") {
      state = "loading";
      redraw();
      void load(true);
    }
  };

  /** A sentence about the slides. False leaves it for an agent. */
  const typed = (text: string): boolean => {
    if (state !== "ready" || !v.canChange) return false;
    const at = v.slides[v.i]?.id ?? null;
    const what = read(text, { slides: v.slides, numbers, at, today: v.today, adding: v.adding !== "" });
    if (!what) return false;
    void apply(what, { slides: v.slides, at, act: (n, i) => ctx.data.act(n, i), last: undo }).then(async (done) => {
      await load();
      if (done.show) {
        held = HELD;
        go(v.slides.findIndex((s) => s.id === done.show));
      }
      if (done.adding) {
        v.adding = "choose";
        show();
      }
      say(done.note, done.undo);
    }, failed);
    return true;
  };

  const click = (e: MouseEvent): void => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
    if (dragging.dragged() || !b) return;
    press(b.dataset["a"] ?? "", b.dataset["k"] ?? "");
  };
  const submit = (e: Event): void => {
    e.preventDefault();
    // Enter in the code box adds no slide
    const box = (e.target as HTMLElement).querySelector<HTMLInputElement>("input[name=say]");
    if (box) {
      if (typed(box.value.trim())) box.value = "";
      return;
    }
    const words = v.pairing ? "" : $<HTMLInputElement>(".tvu input")?.value.trim();
    if (words) void addOne({ kind: "text", text: words });
  };
  /** Arrows walk the list; with Alt they carry the slide along. */
  const keys = (e: KeyboardEvent): void => {
    dragging.dragged();
    if (e.key === "Escape" && v.adding && !small) return press("noadd", "");
    const thumb = (e.target as HTMLElement).closest<HTMLElement>(".str .th");
    if (!thumb || thumb.dataset["id"] === "add" || !e.key.startsWith("Arrow")) return;
    e.preventDefault();
    const i = v.slides.findIndex((s) => s.id === thumb.dataset["id"]);
    const j = i + (e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1);
    const other = v.slides[j];
    if (i < 0 || !other) return;
    if (e.altKey) {
      if (v.canChange) void moveTo(thumb.dataset["id"] ?? "", j);
      return;
    }
    held = 0;
    go(j);
    $(`.th[data-id="${CSS.escape(other.id)}"] .tb`)?.focus();
  };
  /** Full screen is outside this element, so it is listened for on the document. */
  const bigKeys = (e: KeyboardEvent): void => {
    if (!small) return;
    if (e.key === "Escape") shrink();
    else if (e.key === "ArrowRight" || e.key === " ") step(1);
    else if (e.key === "ArrowLeft") step(-1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const dragging = drag(el, () => v.canChange, (id, to) => void moveTo(id, to));
  const unpair = pairing(el, { ctx: () => ctx, v, say: (note) => say(note), draw: () => (show(), foot(), arm()), load: () => load() });
  el.addEventListener("click", click);
  el.addEventListener("submit", submit);
  el.addEventListener("keydown", keys);
  document.addEventListener("keydown", bigKeys, true);

  redraw();
  tick();
  void load().then(() => {
    if (!alive) return;
    unwatch = ctx.data.watch("tv.show", {}, () => {
      void load();
    });
  });

  return {
    say: typed,
    hint: () => (v.canChange ? "Add a slide, or change this one" : ""),
    update(next) {
      const theme = ctx.theme;
      ctx = { ...ctx, ...next };
      if (ctx.theme === theme) return;
      shrink();
      el.classList.toggle("dark", ctx.theme === "dark");
    },
    unmount() {
      alive = false;
      small?.();
      small = null;
      winning?.();
      stopWait();
      stopNote();
      stopTick();
      unwatch();
      dragging.stop();
      unpair();
      el.removeEventListener("click", click);
      el.removeEventListener("submit", submit);
      el.removeEventListener("keydown", keys);
      document.removeEventListener("keydown", bigKeys, true);
      el.innerHTML = "";
    },
  };
}
