// The page behind a project's name while the project has no goal: the name, "No goal yet." and, for who may change the project, a field that adds one. Or the person says it in the project's own message box.
// It says there is none only when the server said so: a goal the reader may not open is not "none". A goal set meanwhile takes this page's place. Text from data goes through esc().
import { DEADLINES, MAX_TITLE } from "./new-goal.ts";
import { esc } from "../esc.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import type { OfProject } from "./queries.ts";

const WORDS = { yes: "No goal yet.", ended: "The last goal is over.", hidden: "This project has a goal that you cannot open.", unknown: "There is no goal here that you can open." };

/** Mounts the page for a project's id. `goal` is the goal's own page. */
export function noGoal(el: HTMLElement, first: SurfaceCtx, goal: (el: HTMLElement, ctx: SurfaceCtx) => Surface): Surface {
  let ctx = first;
  const project = first.id ?? "";
  let known: OfProject | null = null;
  let failed = false;
  let alive = true;
  let real: Surface | null = null;
  // what is typed and chosen lives here, so a redraw keeps it
  let title = "";
  let days = 7;
  let notice = "";
  let adding = false;

  const form = (): string => `<form class="g-new" data-newgoal>
      <input data-gt value="${esc(title)}" maxlength="${MAX_TITLE}" placeholder="What should be done?" aria-label="What should be done?">
      <select data-days aria-label="Due">${DEADLINES.map((d) => `<option value="${d.days}"${d.days === days ? " selected" : ""}>${d.label}</option>`).join("")}</select>
      <button type="submit" class="g-btn pri">Add a goal</button>
    </form>
    ${notice ? `<p class="g-note" role="alert">${esc(notice)}</p>` : ""}
    <p><button type="button" class="g-tx" data-ga="begin">Say it in the chat</button></p>`;

  const draw = (): void => {
    if (!alive || real) return;
    const none = known?.none ?? "unknown";
    const said = failed ? "This project could not be opened." : "Opening\u2026";
    el.innerHTML = `<div class="v2 v2-goal v-goal" data-theme="${esc(ctx.theme)}"><div class="g-pane">
      <header class="g-hd">${known ? `<h1>${esc(known.name)}</h1><p>${esc(WORDS[none])}</p>` : `<p role="status">${esc(said)}</p>`}</header>
      ${known && (none === "yes" || none === "ended") ? form() : ""}
      ${known?.last ? `<p><button type="button" class="g-tx" data-ga="last">See ${esc(known.last.title || "the last goal")}</button></p>` : ""}
    </div></div>`;
  };
  const onClick = (e: Event): void => {
    const b = (e.target as Element | null)?.closest?.("[data-ga]") as HTMLElement | null;
    if (b?.dataset["ga"] === "begin") ctx.onOpen({ kind: "project", id: project, begin: "goal" });
    if (b?.dataset["ga"] === "last" && known?.last) ctx.onOpen({ kind: "goal", id: known.last.id });
  };
  const onTyped = (e: Event): void => {
    const f = e.target as HTMLInputElement | HTMLSelectElement;
    if (f.matches?.("[data-gt]")) title = f.value;
    else if (f.matches?.("[data-days]")) days = Number(f.value);
  };
  const onSubmit = (e: Event): void => {
    if (!(e.target as Element).matches?.("[data-newgoal]")) return;
    e.preventDefault();
    if (adding) return;
    if (!title.trim()) {
      notice = "Say what should be done.";
      draw();
      el.querySelector<HTMLInputElement>("[data-gt]")?.focus();
      return;
    }
    adding = true;
    notice = "";
    void ctx.data
      .act("goal.add", { projectId: project, title, days, now: ctx.now() })
      .then(async () => take(await ctx.data.get("goal.of_project", { projectId: project })))
      .catch((err: { sentence?: string }) => {
        notice = err.sentence ?? "The goal was not made. Try again.";
        draw();
      })
      .finally(() => (adding = false));
  };
  const leave = (): void => {
    stop();
    el.removeEventListener("click", onClick);
    el.removeEventListener("input", onTyped);
    el.removeEventListener("change", onTyped);
    el.removeEventListener("submit", onSubmit);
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
  el.addEventListener("input", onTyped);
  el.addEventListener("change", onTyped);
  el.addEventListener("submit", onSubmit);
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
