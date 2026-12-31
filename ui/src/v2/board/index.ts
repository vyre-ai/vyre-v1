// The live board of a project: the drawing its lead made, or the plain plan when there is none or it broke. The Forum mounts it beside a project's posts, by its name "board" and the project's id.
// The drawing is somebody else's code. It is run shut off from everything (runner.ts), answers with a list of parts (picture.ts), and Vyre builds the picture from those itself (picture-frame.ts).
import { deviceZone, offsetMinAt } from "../../../../lib/zones.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { esc as E } from "../esc.ts";
import type { BoardFacts } from "../view/board-read.ts";
import { closestEl, setMarkup } from "../view/dom.ts";
import { pictureFrame, type PictureFrame } from "./picture-frame.ts";
import { readPicture } from "./picture.ts";
import type { BoardNow } from "./queries.ts";
import { runProgram, type Why } from "./runner.ts";

const GONE = "This board is not here.";

const part = (title: string, rows: { b: string; s: string }[]): string =>
  rows.length ? `<section><h2>${E(title)}</h2><ul>${rows.map((r) => `<li><b>${E(r.b)}</b>${r.s ? `<span>${E(r.s)}</span>` : ""}</li>`).join("")}</ul></section>` : "";

/** The plain plan: the goal, who is on what, what waits for somebody, and the tasks. */
export function plainPlan(f: BoardFacts): string {
  const g = f.goal;
  const body =
    (g ? `<section class="bd-goal"><h2>Goal</h2><p><b>${E(g.title)}</b></p>${g.line ? `<p>${E(g.line)}</p>` : ""}</section>` : "") +
    part("Working now", f.working.map((x) => ({ b: `${x.who} on ${x.on}`, s: x.line }))) +
    part("Waiting for an answer", f.waiting.map((x) => ({ b: x.what, s: [x.who, x.on].filter(Boolean).join(", ") }))) +
    part("Tasks", f.tasks.map((x) => ({ b: x.title, s: x.state })));
  return body || `<p class="bd-note">Nothing here yet. It fills in when the work starts.</p>`;
}

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0;
  let turn = 0;
  let picture: PictureFrame | null = null;
  let shown: number | null = null;
  let offNow: () => void = () => undefined;
  let offInside: () => void = () => undefined;
  const ac = new AbortController();
  const root = el.ownerDocument.createElement("div");
  root.className = "bd";
  el.classList.add("v2", "v2-board");
  el.replaceChildren(root);

  const theme = (): void => {
    el.dataset["theme"] = ctx.theme;
    picture?.dress();
  };
  const say = (html: string): void => {
    setMarkup(root, html);
    root.dataset["ready"] = "1";
  };
  const clear = (): void => {
    offInside();
    offInside = () => undefined;
    picture = null;
  };
  /** Nothing of the project stays on the screen, and nothing is asked any more. */
  const gone = (): void => {
    turn++;
    clear();
    offNow();
    say(`<p class="bd-note">${GONE}</p>`);
  };
  const failed = (e: unknown): void => {
    clear();
    offNow();
    shown = null;
    say(`<p class="bd-note">${E((e as { sentence?: string }).sentence ?? "The board could not be opened.")} <button type="button" class="bd-again" data-a="again">Try again</button></p>`);
  };

  const plain = (projectId: string): void => {
    clear();
    const tzOffsetMin = offsetMinAt(ctx.now(), deviceZone());
    offInside = ctx.data.watch("board.facts", { projectId, tzOffsetMin }, (v) => {
      if (v === null) return gone();
      say(plainPlan(v as BoardFacts));
    });
  };

  /** The drawing broke: everybody gets the plain plan, and the project's lead is told once for each version. */
  const broke = (projectId: string, version: number, why: Why): void => {
    plain(projectId);
    // the plan is already there for whoever looks; if telling the lead fails, the next one who opens the board tells it
    void Promise.allSettled([ctx.data.act("board.broke", { projectId, version, why })]);
  };

  const drawing = (projectId: string, version: number, program: string): void => {
    clear();
    const mine = turn;
    let next: { facts: BoardFacts } | null = null;
    let stopRun: (() => void) | null = null;
    const draw = (facts: BoardFacts): void => {
      // one run at a time: what changed meanwhile is drawn after it, and the last picture stays until then
      if (stopRun) return void (next = { facts });
      stopRun = runProgram(el, ctx, program, facts, (r) => {
        stopRun = null;
        if (mine !== turn) return;
        const p = "why" in r ? null : readPicture(r.picture);
        if (p === null || typeof p === "string") return broke(projectId, version, "why" in r ? r.why : p === "big" ? "big" : "bad");
        picture ??= pictureFrame(root);
        picture.show(p);
        root.dataset["ready"] = "1";
        const waiting = next;
        next = null;
        if (waiting) draw(waiting.facts);
      });
    };
    const offFacts = ctx.data.watch("board.facts", { projectId, tzOffsetMin: offsetMinAt(ctx.now(), deviceZone()) }, (v) => {
      if (mine !== turn) return;
      if (v === null) return gone();
      draw(v as BoardFacts);
    });
    offInside = () => {
      offFacts();
      stopRun?.();
      stopRun = null;
    };
  };

  const heard = (projectId: string, now: BoardNow | null): void => {
    if (!now) return gone();
    const version = now.version ?? 0;
    if (version === shown) return;
    shown = version;
    turn++;
    if (now.program) drawing(projectId, version, now.program);
    else plain(projectId);
  };

  const open = async (): Promise<void> => {
    clear();
    offNow();
    shown = null;
    const mine = ++turn;
    const projectId = ctx.id ?? "";
    say(`<p class="bd-note">Opening the board.</p>`);
    delete root.dataset["ready"];
    try {
      const now = (await ctx.data.get("board.now", { projectId })) as BoardNow | null;
      if (mine !== turn) return;
      heard(projectId, now);
      if (now) offNow = ctx.data.watch("board.now", { projectId }, (v) => heard(projectId, v as BoardNow | null));
    } catch (e) {
      if (mine === turn) failed(e);
    }
  };

  root.addEventListener("click", (e) => {
    if (closestEl(e.target, "[data-a=again]")) void open();
  }, { signal: ac.signal });
  theme();
  void open();

  return {
    update(p) {
      const before = ctx.id;
      ctx = { ...ctx, ...p };
      theme();
      if (ctx.id !== before) void open();
    },
    unmount() {
      turn++;
      clear();
      offNow();
      ac.abort();
      el.replaceChildren();
    },
  };
}
