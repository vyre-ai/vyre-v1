// The add panel on its own, for a screen that has its own list (the phone): paste a link or find one, add it, then Done goes back.
import type { Surface, SurfaceCtx } from "../surface.ts";
import { connect } from "./connect.ts";

interface Pressed { dataset: { a?: string; id?: string; v?: string } }

export function mountAdd(el: HTMLElement, first: SurfaceCtx, done: () => void): Surface {
  let ctx = first;
  let alive = true;
  const links = connect({ ctx: () => ctx }, async () => {});
  const draw = () => {
    if (!alive) return;
    el.classList.add("v2-learn", "nw");
    el.classList.toggle("dark", ctx.theme === "dark");
    el.innerHTML = `<div class="w">${links.page()}</div>`; // standard-ok: the panel puts every value through esc()
  };
  const run = (p: Promise<unknown>) => {
    p.then(draw, (e: unknown) => { links.fail(e instanceof Error && e.message ? e.message : "That did not work."); draw(); });
  };
  const onClick = (e: { target: unknown; stopPropagation?: () => void }) => {
    const t = e.target as { closest?: (s: string) => Element | null } | null;
    const b = t?.closest ? (t.closest("[data-a]") as unknown as Pressed | null) : null;
    if (!b?.dataset.a?.startsWith("x.")) return;
    // the screen around this has its own presses; these are only for the panel
    e.stopPropagation?.();
    if (b.dataset.a === "x.close") return done();
    run(links.press(b.dataset.a, b.dataset.id, b.dataset.v));
  };
  const onInput = (e: { target: unknown }) => {
    const t = e.target as { dataset?: { in?: string }; value?: string } | null;
    if (t?.dataset?.in) links.input(t.dataset.in, t.value ?? "");
  };
  el.addEventListener("click", onClick);
  el.addEventListener("input", onInput);
  run(links.open("x.add"));
  return {
    update(next) { ctx = { ...ctx, ...next }; },
    unmount() { alive = false; el.removeEventListener("click", onClick); el.removeEventListener("input", onInput); links.close(); },
  };
}
