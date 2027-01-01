// The page of the way in: the heading, the line, the big face and the move from step to step stay; each step fills its two places and says how it ended.
import { esc } from "../esc.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { before, first, keep, next, resume, skip } from "./path.ts";
import type { World } from "./path.ts";
import { SUN, other, turn } from "./sun.ts";
import type { Env, Facts, Parts, StepCtx, StepKey } from "./types.ts";
import { FIRST_FACE, createWho } from "./who.ts";

const PAGE =
  `<div class="top">Vyre<div class="dm"><button type="button" class="sun" data-a="sun">${SUN}</button><img class="me" alt="You" hidden></div></div>` +
  `<div class="win"><div class="one"><h1 tabindex="-1"></h1><div class="floor"><em></em><div class="who" aria-hidden="true"></div></div><div class="under"></div></div><div class="foot"></div></div>`;

/** How long the end waits for its save before Home opens anyway. */
const WAIT_FOR_SAVE = 4000;

interface Open {
  floor: HTMLElement;
  under: HTMLElement;
  stop: AbortController;
}

export function mountFrame(el: HTMLElement, start: SurfaceCtx, env: Env, parts: Parts): Surface {
  let ctx = start, theme = start.theme, facts: Facts = { how: "new", name: "" }, now: Open | null = null, photoUrl = "", saving: Promise<unknown> = Promise.resolve();
  const life = new AbortController(), doc = el.ownerDocument;
  const root = doc.createElement("div");
  root.className = "v2-welcome";
  root.innerHTML = PAGE; // standard-ok: our own fixed markup
  el.replaceChildren(root);
  const q = <T extends HTMLElement>(s: string): T => root.querySelector<T>(s)!;
  const h1 = q("h1"), floor = q(".floor"), under = q(".under"), sun = q("[data-a=sun]"), me = q<HTMLImageElement>(".me");
  const still = (): boolean => doc.documentElement.hasAttribute("data-vf-still") || !!doc.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const who = createWho(root, q(".who"), life.signal, still);
  const world = (): World => ({ has: (k) => parts.steps.some((s) => s.key === k), needsLicense: env.needsLicense, claimed: env.call() !== null });

  const head = (text: string, soft?: string): void => {
    h1.innerHTML = esc(text) + (soft ? ` <span>${esc(soft)}</span>` : ""); // standard-ok: both parts are escaped
  };
  const look = (): void => {
    el.dataset["theme"] = theme;
    root.dataset["look"] = theme;
    const words = theme === "dark" ? "Light" : "Dark";
    sun.title = words;
    sun.setAttribute("aria-label", words);
  };
  const photo = (): void => {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = facts.photo ? URL.createObjectURL(facts.photo) : "";
    me.hidden = !photoUrl;
    if (photoUrl) me.src = photoUrl;
    else me.removeAttribute("src");
  };
  const learn = (p: Partial<Facts>): void => {
    const was = facts.photo;
    facts = { ...facts, ...p };
    if (facts.photo !== was) photo();
  };
  /** One save after the other, so an older place never lands on top of a newer one. */
  const save = (at: StepKey | "home"): Promise<boolean> => {
    const what = keep(at, facts);
    const kept = saving.then(() => env.save(what)).then(() => true, (e: unknown) => {
      ctx.onAction({ type: "failed", what: "welcome.save", error: e instanceof Error ? e.message : String(e) });
      return false;
    });
    saving = kept;
    return kept;
  };

  /** The step that was there fades where it stood and can no longer be pressed or heard. */
  function leave(): void {
    if (!now) return;
    const { floor: f, under: u, stop } = now;
    now = null;
    stop.abort();
    for (const x of [f, u]) {
      x.classList.remove("on");
      x.inert = true;
    }
    const gone = (): void => { f.remove(); u.remove(); };
    if (still()) gone();
    else ctx.later(350, gone);
  }
  function layer(into: HTMLElement): HTMLElement {
    const d = doc.createElement("div");
    d.className = "lay";
    into.append(d);
    return d;
  }
  function trouble(at: Open, line: string, again: () => void): void {
    at.floor.replaceChildren();
    head("That did not work.");
    at.under.innerHTML = `<p class="hint" role="alert">${esc(line)}</p><div class="act"><button type="button" class="go">Try again</button></div>`; // standard-ok: the line is escaped
    const b = at.under.querySelector("button");
    b?.addEventListener("click", () => {
      b.disabled = true; // a second press while the answer is on its way would open the page twice
      again();
    }, { signal: at.stop.signal });
  }
  function place(name: string): Open {
    const hadFocus = now !== null;
    leave();
    root.dataset["step"] = name;
    const o: Open = { floor: layer(floor), under: layer(under), stop: new AbortController() };
    now = o;
    void o.under.offsetWidth; // drawn once unseen, so it comes in; and shown before the step runs, because what is hidden takes no focus
    o.floor.classList.add("on");
    o.under.classList.add("on");
    q(".win").scrollTop = 0;
    if (hadFocus) h1.focus({ preventScroll: true }); // the pressed button is gone; a step that has something to type moves it on
    return o;
  }

  function go(to: StepKey | "home"): void {
    if (life.signal.aborted) return;
    if (to === "home") return finish();
    const step = parts.steps.find((s) => s.key === to);
    if (!step) return go(next(to, facts, world()));
    void save(to);
    head("");
    const o = place(to), here = (fn: () => void): void => { if (!o.stop.signal.aborted) fn(); };
    const show = (state: Parameters<StepCtx["who"]>[0], play?: "pop" | "wake", face?: string): void => who.show(state, face ?? facts.agent?.face ?? FIRST_FACE, play);
    show(facts.awake || to === "chats" || to === "knows" ? "awake" : "resting");
    const c: StepCtx = {
      now: () => ctx.now(),
      floor: o.floor,
      under: o.under,
      head: (t, s) => here(() => head(t, s)),
      who: (state, play, face) => here(() => show(state, play, face)),
      get facts() { return facts; },
      set: (p) => {
        if (o.stop.signal.aborted) return Promise.resolve(false);
        learn(p);
        return save(to);
      },
      get call() { return env.call(); },
      env,
      signal: o.stop.signal,
      after: (ms, fn) => {
        if (o.stop.signal.aborted) return;
        const cancel = ctx.later(ms, () => here(fn));
        o.stop.signal.addEventListener("abort", cancel, { once: true });
      },
      get canBack() { return before(to, facts, world()) !== null; },
      done: (p) => here(() => { if (p) learn(p); go(next(to, facts, world())); }),
      later: () => here(() => go(skip(to, facts, world()))),
      back: () => here(() => { const b = before(to, facts, world()); if (b) go(b); }),
    };
    try {
      step.open(c);
    } catch (e) {
      ctx.onAction({ type: "failed", what: `welcome.${to}`, error: e instanceof Error ? e.message : String(e) });
      here(() => trouble(o, "This page could not open.", () => go(to)));
    }
  }

  function finish(): void {
    leave();
    root.dataset["step"] = "home";
    head("");
    // the app opens Home once the end is kept, so a reload right after does not come back here; a save that never answers keeps nobody out
    let told = false;
    const out = (): void => {
      if (told || life.signal.aborted) return;
      told = true;
      ctx.onAction({ type: "welcome-done", agent: facts.agent ?? null });
    };
    const cancel = ctx.later(WAIT_FOR_SAVE, out);
    void save("home").then(() => { cancel(); out(); });
  }

  function begin(): void {
    env.saved().then(
      (s) => {
        if (life.signal.aborted) return;
        const r = resume(s, world());
        facts = r.facts;
        go(r.at);
      },
      (e: unknown) => {
        // starting over here could make a second agent, so it asks again instead
        if (life.signal.aborted) return;
        ctx.onAction({ type: "failed", what: "welcome.saved", error: e instanceof Error ? e.message : String(e) });
        if (!world().claimed) return go(first(facts, world()));
        trouble(place("wait"), "Vyre could not see where you were.", begin);
      },
    );
  }

  sun.addEventListener("click", () => turn(sun, still(), () => {
    theme = other(theme);
    look();
    ctx.onAction({ type: "theme", theme });
  }), { signal: life.signal });
  root.dataset["step"] = "wait";
  look();
  parts.foot?.(q(".foot"), life.signal);
  begin();

  return {
    update(p) {
      ctx = { ...ctx, ...p };
      if (p.theme && p.theme !== theme) {
        theme = p.theme;
        look();
      }
    },
    unmount() {
      life.abort();
      now?.stop.abort();
      if (photoUrl) URL.revokeObjectURL(photoUrl);
      root.remove();
    },
  };
}
