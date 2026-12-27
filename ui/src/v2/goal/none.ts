// The page behind a project's name while the project has no goal: the name, "No goal yet." and one button, which begins the sentence in the project's own message box.
// It says there is none only when the server said so: a goal the reader may not open is not "none". A goal set meanwhile takes this page's place. Text from data goes through esc().
import { esc } from "../esc.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import type { OfProject } from "./queries.ts";

const WORDS = { yes: "No goal yet.", hidden: "This project has a goal that you cannot open.", unknown: "There is no goal here that you can open." };

/** Mounts the page for a project's id. `goal` is the goal's own page. */
export function noGoal(el: HTMLElement, first: SurfaceCtx, goal: (el: HTMLElement, ctx: SurfaceCtx) => Surface): Surface {
  let ctx = first;
  const project = first.id ?? "";
  let known: OfProject | null = null;
  let failed = false;
  let alive = true;
  let real: Surface | null = null;

  const draw = (): void => {
    if (!alive || real) return;
    const none = known?.none ?? "unknown";
    const said = failed ? "This project could not be opened." : "Opening\u2026";
    el.innerHTML = `<div class="v2 v2-goal v-goal" data-theme="${esc(ctx.theme)}"><div class="g-pane">
      <header class="g-hd">${known ? `<h1>${esc(known.name)}</h1><p>${esc(WORDS[none])}</p>` : `<p role="status">${esc(said)}</p>`}</header>
      ${known && none !== "hidden" ? `<p><button type="button" class="g-btn pri" data-ga="begin">Add a goal</button></p>` : ""}
    </div></div>`;
  };
  const onClick = (e: Event): void => {
    const b = (e.target as Element | null)?.closest?.("[data-ga]") as HTMLElement | null;
    if (b?.dataset["ga"] === "begin") ctx.onOpen({ kind: "project", id: project, begin: "goal" });
  };
  const leave = (): void => {
    stop();
    el.removeEventListener("click", onClick);
    el.innerHTML = "";
  };
  const take = (v: unknown): void => {
    const got = v as OfProject | null;
    if (!alive || real || !got) return;
    if (got.goal) {
      leave();
      ctx = { ...ctx, id: got.goal };
      real = goal(el, ctx);
      return;
    }
    if (!got.name || (known?.name === got.name && known.none === got.none)) return;
    known = got;
    draw();
  };

  el.addEventListener("click", onClick);
  const stop = ctx.data.watch("goal.of_project", { projectId: project }, take);
  draw();
  void ctx.data.get("goal.of_project", { projectId: project }).catch(() => null).then((v) => {
    take(v);
    if (!alive || real || known) return;
    failed = true;
    draw();
  });

  return {
    update(next) {
      ctx = { ...ctx, ...next, id: real ? (next.id ?? ctx.id ?? "") : project };
      if (real) real.update(next);
      else if (next.theme) draw();
    },
    hint: () => real?.hint?.() ?? "Ask about this project",
    unmount() {
      alive = false;
      if (real) real.unmount();
      else leave();
    },
  };
}
