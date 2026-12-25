// The goal surface: mount(el, ctx) draws the tile, the goal pane (Overview, Plan, Decisions, Activity) or the plan before Go.
// All state lives inside mount; every effect goes through ctx.data.act; text from data is escaped in view.ts.
import type { Surface, SurfaceCtx, SurfaceTarget } from "../surface.ts";
import { CHECKIN } from "./queries.ts";
import type { ActRow, Board, GoalSnap, Note, Piece, WhoId } from "./queries.ts";
import { goalPane, newUi, planView, tile, typedDollars, typedNumber } from "./view.ts";
import type { Data, Tab, Ui } from "./view.ts";

type View = "tile" | "goal" | "plan";

/** Fold keys that `open=<key>` opens in both the goal pane and the plan. */
const ALL_FOLDS = ["learned", "exact", "spent", "report", "ladder"];

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first;
  const ui: Ui = newUi();
  const data: Partial<Data> = {};
  let alive = true;
  let stops: (() => void)[] = [];
  let loadedId = "";
  let actLoaded = false;
  let tookPending = false;
  let toBudget = ctx.view === "budget"; // opened by a "Raise the budget" button elsewhere

  const id = (): string => ctx.id ?? "calls";
  const view = (): View => (ctx.view === "tile" || ctx.view === "plan" ? ctx.view : "goal");
  const still = (): boolean => (ctx.start ?? []).includes("still");
  let loaded = false;
  const EMPTY = '<p class="g-note g-empty">Nothing here yet.</p>';
  // a read the product cannot answer yet is null: the goal itself is what must be there; the rest draws as empty
  const ready = (): Data | null =>
    data.snap
      ? ({
          ...data,
          now: ctx.now(),
          pieces: data.pieces ?? [],
          notes: data.notes ?? {},
          board: data.board ?? { facts: [], decisions: [], questions: [] },
          act: data.act ?? [],
        } as Data)
      : null;

  /* ---------- start tokens ---------- */
  const applyStart = (): void => {
    for (const t of ctx.start ?? []) {
      if (t.startsWith("tab=")) ui.tab = t.slice(4) as Tab;
      else if (t.startsWith("open=")) {
        const k = t.slice(5);
        if (k.startsWith("check:")) {
          ui.tab = "plan";
          ui.open[k] = true;
        } else if (k === "all") ALL_FOLDS.forEach((x) => (ui.open[x] = true));
        else {
          // the prototype's token says "spend" where its markup says "spent"
          ui.open[k === "spend" ? "spent" : k] = true;
          ui.planOpen[k] = true;
        }
      } else if (t === "go") ui.started = true;
      else if (t === "capped") ui.capped = true;
      else if (t === "took") {
        ui.tab = "plan";
        ui.open["check:follow"] = true;
        ui.moved.follow = true;
        tookPending = true;
      }
    }
  };

  /* ---------- drawing ---------- */
  const draw = (): void => {
    if (!alive) return;
    const d = ready();
    const top = el.scrollTop;
    el.classList.add("v2", "v2-goal", `v-${view()}`);
    for (const v of ["tile", "goal", "plan"]) if (v !== view()) el.classList.remove(`v-${v}`);
    if (ctx.theme === "dark") el.setAttribute("data-theme", "dark");
    else el.removeAttribute("data-theme");
    if (still()) el.setAttribute("data-still", "");
    else el.removeAttribute("data-still");
    if (!d) {
      el.innerHTML = loaded ? EMPTY : ""; // standard-ok: a fixed string
      return;
    }
    el.innerHTML = view() === "tile" ? tile(d, ui) : view() === "plan" ? planView(d, ui) : goalPane(d, ui); // standard-ok: view.ts escapes every value from data with esc()
    el.scrollTop = top;
  };

  /** Start, Pause, Carry on, the budget and the number say why when they are refused; every other action is put right by the read that follows. */
  const control = async (
    name: "goal.go" | "goal.pause" | "goal.resume" | "goal.budget" | "goal.number",
    input: Record<string, unknown> = {},
  ): Promise<void> => {
    ui.notice = "";
    try {
      await ctx.data.act(name, { id: id(), ...input });
    } catch (e) {
      ui.notice = (e as { sentence?: string }).sentence ?? "That did not work.";
    }
    await reload();
  };

  /* ---------- reading ---------- */
  const apply: Record<string, (v: unknown) => void> = {
    "goal.snap": (v) => (data.snap = v as GoalSnap),
    "goal.pieces": (v) => (data.pieces = v as Piece[]),
    "goal.notes": (v) => (data.notes = v as Record<WhoId, Note[]>),
    "goal.board": (v) => (data.board = v as Board),
    "goal.activity": (v) => (data.act = v as ActRow[]),
  };
  const names = (): string[] => [
    "goal.snap",
    "goal.pieces",
    "goal.notes",
    "goal.board",
    ...(ui.tab === "activity" ? ["goal.activity"] : []),
  ];

  async function reload(): Promise<void> {
    if (!alive) return;
    const g = id();
    await Promise.all(
      names().map(async (q) => {
        try {
          const v = await ctx.data.get(q, { id: g });
          if (alive && g === id()) apply[q]!(v);
        } catch {
          // standard-ok: a failed read keeps what was shown
        }
      }),
    );
    if (ui.tab === "activity") actLoaded = true;
    if (tookPending && data.snap) {
      tookPending = false;
      try {
        await ctx.data.act("goal.assign", { id: g, piece: "follow", to: data.snap.owner });
        const v = await ctx.data.get("goal.pieces", { id: g });
        if (alive) data.pieces = v as Piece[];
      } catch {
        // standard-ok: the token is a test affordance; a failure leaves the plan as read
      }
    }
    // only while it still waits for money: a window brought back later opens as it always does
    if (toBudget && data.snap) {
      toBudget = false;
      if (data.snap.pause?.raise) {
        ui.tab = "plan";
        ui.budEdit = "money";
      }
    }
    loaded = true;
    draw();
  }

  const subscribe = (): void => {
    stops.forEach((s) => s());
    stops = ["goal.snap", "goal.pieces", "goal.notes", "goal.board"].map((q) =>
      ctx.data.watch(q, { id: id() }, (v) => {
        if (!alive) return;
        apply[q]!(v);
        draw();
      }),
    );
    loadedId = id();
  };

  /* ---------- doing ---------- */
  const open = (t: SurfaceTarget): void => ctx.onOpen(t);
  const tell = (a: { type: string; [k: string]: unknown }): void => ctx.onAction(a);
  const act = async (name: string, input: Record<string, unknown>): Promise<void> => {
    try {
      await ctx.data.act(name, { id: id(), ...input });
    } catch {
      // standard-ok: a failed action is followed by a read that puts back what is true
    }
    await reload();
  };

  const onClick = (e: Event): void => {
    const b = (e.target as Element | null)?.closest?.("[data-ga]") as HTMLElement | null;
    if (!b || !el.contains(b)) return;
    const a = b.dataset.ga ?? "";
    const k = b.dataset.k ?? "";
    const d = ready();
    if (a === "pause" || a === "resume") return void control(a === "pause" ? "goal.pause" : "goal.resume");
    if (a === "start") return void control("goal.go");
    if (a === "goal") open({ kind: "goal", id: id() });
    else if (a === "tab") {
      ui.tab = k as Tab;
      if (k === "activity" && !actLoaded) void reload();
      else draw();
    } else if (a === "fold") {
      ui.open[k] = !ui.open[k];
      draw();
    } else if (a === "pfold") {
      ui.planOpen[k] = !ui.planOpen[k];
      draw();
    } else if (a === "app") open({ kind: "app", id: "outreach", view: k });
    else if (a === "agent") open({ kind: "agent", id: k });
    else if (a === "thread") {
      const chat = d?.snap.now[Number(k)]?.chat;
      if (chat) open({ kind: "chat", id: chat.id, title: chat.title });
      else {
        // work left open with no chat you may open is still a line in the plan
        ui.tab = "plan";
        draw();
      }
    } else if (a === "open") open({ kind: b.dataset.kind ?? "", id: k });
    else if (a === "check") {
      const i = Number(k);
      if (b.dataset.scope === "plan") {
        ui.planCheck = i;
        draw();
      } else void act("goal.checkin", { value: i });
      tell({ type: "checkin", value: CHECKIN[i] });
    } else if (a === "editlim") {
      ui.edit = Number(k);
      draw();
      const i = el.querySelector("[data-lim]") as HTMLInputElement | null;
      if (i) {
        i.focus();
        i.setSelectionRange(i.value.length, i.value.length);
      }
    } else if (a === "edbud") {
      ui.tab = k === "number" ? "overview" : "plan";
      ui.budEdit = k;
      draw();
      const i = el.querySelector("[data-bud]") as HTMLInputElement | null;
      if (i) {
        i.focus();
        i.select();
      }
    } else if (a === "takeover" && d) {
      const p = d.pieces.find((x) => x.id === k);
      if (!p) return;
      ui.moved[k] = true;
      void act("goal.assign", { piece: k, to: d.snap.owner });
      tell({ type: "takeover", piece: k, from: p.agent, to: d.snap.owner });
    } else if (a === "handback" && d) {
      const p = d.pieces.find((x) => x.id === k);
      if (!p) return;
      ui.moved[k] = true;
      void act("goal.assign", { piece: k, to: p.back });
      tell({ type: "handback", piece: k, to: p.back });
    } else if (a === "say" && d) {
      const n = (d.notes[k] ?? [])[Number(b.dataset.i)];
      if (!n) return;
      void act("goal.say", { to: k, about: n.text });
      tell({ type: "say", to: k, about: n.text });
    } else if (a === "go" && d) {
      const n = ui.n ?? d.snap.draft.sentence.n;
      const date = ui.date ?? d.snap.draft.sentence.date;
      ui.started = true;
      draw();
      void ctx.data.act("goal.go", { id: id(), n: Number(n) || n, date });
      tell({ type: "go", goal: { id: id(), n, date } });
    }
  };

  const saveRule = (save: boolean): void => {
    const i = el.querySelector("[data-lim]") as HTMLInputElement | null;
    if (!i || ui.edit < 0) return;
    const index = Number(i.dataset.lim ?? ui.edit);
    const text = i.value.trim();
    ui.edit = -1;
    if (save && text) {
      void act("goal.limit", { index, text });
      tell({ type: "limit", index, text });
    } else draw();
  };
  /** The budget, or the number of a goal its owner counts: one field, open one at a time. */
  const saveBudget = (save: boolean): void => {
    const i = el.querySelector("[data-bud]") as HTMLInputElement | null;
    if (!i || !ui.budEdit) return;
    const number = ui.budEdit === "number";
    const v = number ? typedNumber(i.value) : typedDollars(i.value);
    ui.budEdit = "";
    ui.notice =
      save && v === null && i.value.trim()
        ? number
          ? "That is not a number. Type one like 3."
          : "That is not an amount. Type one like 20."
        : "";
    if (number) {
      if (save && v !== null) void control("goal.number", { value: v });
      return draw();
    }
    if (save && v !== null && v !== ready()?.snap.budget) {
      void control("goal.budget", { value: v });
      tell({ type: "budget", key: "money", value: v });
    } else draw();
  };

  const onKey = (e: KeyboardEvent): void => {
    const t = e.target as Element | null;
    if (t?.matches?.("[data-bud]")) {
      if (e.key === "Enter") saveBudget(true);
      else if (e.key === "Escape") saveBudget(false);
    } else if (t?.matches?.("[data-lim]")) {
      if (e.key === "Enter") saveRule(true);
      else if (e.key === "Escape") saveRule(false);
    }
  };
  const onFocusOut = (e: Event): void => {
    const t = e.target as Element | null;
    if (t?.matches?.("[data-bud]") && ui.budEdit) saveBudget(true);
    else if (t?.matches?.("[data-lim]") && ui.edit >= 0) saveRule(true);
  };
  const onSubmit = (e: Event): void => {
    const f = (e.target as Element | null)?.closest?.("[data-add]");
    if (!f) return;
    e.preventDefault();
    const i = f.querySelector("[data-addf]") as HTMLInputElement | null;
    const text = i?.value.trim() ?? "";
    if (!text) return;
    const kind = /\?$/.test(text) ? "question" : /^decided\b/i.test(text) ? "decision" : "fact";
    void act("goal.board.add", { kind, text: kind === "decision" ? text.replace(/^decided:?\s*/i, "") : text });
    tell({ type: "board", kind, text });
  };
  const onInput = (e: Event): void => {
    const t = e.target as HTMLInputElement | null;
    if (!t?.matches?.("[data-w]")) return;
    const w = t.dataset.w;
    if (w === "n") ui.n = t.value;
    else if (w === "date") ui.date = t.value;
    t.style.width = `${Math.max(1.4, t.value.length * 0.56 + 0.3)}em`;
  };

  el.addEventListener("click", onClick);
  el.addEventListener("keydown", onKey as EventListener);
  el.addEventListener("focusout", onFocusOut);
  el.addEventListener("submit", onSubmit);
  el.addEventListener("input", onInput);

  applyStart();
  draw();
  subscribe();
  void reload();

  return {
    update(next: Partial<SurfaceCtx>): void {
      const prevId = id();
      ctx = { ...ctx, ...next };
      if (next.start) applyStart();
      if (id() !== prevId || loadedId !== id()) {
        for (const k of Object.keys(data)) delete (data as Record<string, unknown>)[k];
        actLoaded = false;
        loaded = false;
        subscribe();
        void reload();
      } else draw();
    },
    hint(): string {
      return view() === "plan" ? "Change the plan, or say Go" : "Ask about this goal";
    },
    unmount(): void {
      alive = false;
      stops.forEach((s) => s());
      stops = [];
      el.removeEventListener("click", onClick);
      el.removeEventListener("keydown", onKey as EventListener);
      el.removeEventListener("focusout", onFocusOut);
      el.removeEventListener("submit", onSubmit);
      el.removeEventListener("input", onInput);
      el.innerHTML = "";
    },
  };
}
