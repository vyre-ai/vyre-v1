// The goal surface: mount(el, ctx) draws the tile, the goal pane (Overview, Plan, Decisions, Activity) or the plan before Go.
// All state lives inside mount; every effect goes through ctx.data.act; text from data is escaped in view.ts.
import { shape } from "../shape.ts";
import type { Surface, SurfaceCtx, SurfaceTarget } from "../surface.ts";
import { keep } from "./keep.ts";
import { noGoal } from "./none.ts";
import type { Activity, Board, Earlier, GoalSnap, Note, Piece, WhoId } from "./queries.ts";
import { addEarlier, joinPages } from "./timeline.ts";
import type { Crew } from "./crew.ts";
import { goalPane, newUi, planView, tile, typedDollars, typedNumber } from "./view.ts";
import type { Data, Tab, Ui } from "./view.ts";

type View = "tile" | "goal" | "plan";

/** Fold keys that `open=<key>` opens in both the goal pane and the plan. */
const ALL_FOLDS = ["learned", "exact", "spent", "report", "ladder"];

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  if (first.id?.startsWith("prj_")) return noGoal(el, first, mount); // a project that has no goal is asked for by its own id
  let ctx = first;
  const ui: Ui = newUi();
  const data: Partial<Data> = {};
  let alive = true;
  let stops: (() => void)[] = [];
  let loadedId = "";
  let me = "";
  let people: Record<WhoId, string> = {};
  let reading = 0;
  let tookPending = false;
  let drawing = false; // a field that goes because the page is drawn again was not left by the person
  let toBudget = ctx.view === "budget"; // opened by a "Raise the budget" button elsewhere

  const id = (): string => ctx.id ?? "calls";
  const view = (): View => (ctx.view === "tile" || ctx.view === "plan" ? ctx.view : "goal");
  const still = (): boolean => (ctx.start ?? []).includes("still");
  let loaded = false;
  const EMPTY = '<p class="g-note g-empty">Nothing here yet. It fills in as the work goes.</p>';
  // a read the product cannot answer yet is null: the goal itself is what must be there; the rest draws as empty
  const ready = (): Data | null =>
    data.snap
      ? ({ ...data, now: ctx.now(), pieces: data.pieces ?? [], notes: data.notes ?? {}, board: data.board ?? { facts: [], decisions: [], questions: [] }, me: me || data.snap.owner, people } as Data)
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
      el.innerHTML = loaded ? EMPTY : shape("rows", 3); // standard-ok: fixed markup
      return;
    }
    const giveBack = keep(el);
    drawing = true;
    el.innerHTML = view() === "tile" ? tile(d, ui) : view() === "plan" ? planView(d, ui) : goalPane(d, ui); // standard-ok: view.ts escapes every value from data with esc()
    drawing = false;
    el.scrollTop = top;
    giveBack();
  };

  /** Start, Pause, Carry on, the budget and the number say why when they are refused; every other action is put right by the read that follows. */
  const control = async (name: "goal.go" | "goal.pause" | "goal.resume" | "goal.budget" | "goal.number" | "goal.answer", input: Record<string, unknown> = {}): Promise<void> => {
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
  };
  /** Who is on the goal's project: read once the goal says which project it belongs to, and again after an add. */
  const readCrew = async (): Promise<void> => {
    const g = id();
    const projectId = data.snap?.projectId;
    if (!projectId) return void (data.crew = null);
    try {
      const v = (await ctx.data.get("goal.crew", { projectId })) as Crew | null;
      if (alive && g === id()) data.crew = v;
    } catch { // standard-ok: the goal still shows without the line
    }
  };
  const addCrew = async (principal: string): Promise<void> => {
    const projectId = data.crew?.projectId;
    if (!projectId || ui.adding) return;
    ui.adding = principal;
    ui.crewFailed = "";
    draw();
    try {
      await ctx.data.act("goal.crew.add", { projectId, principal });
    } catch (e) {
      ui.crewFailed = (e as { sentence?: string }).sentence ?? "They could not be added. Try again.";
    }
    await readCrew();
    ui.adding = "";
    draw();
  };
  const names = ["goal.snap", "goal.pieces", "goal.notes", "goal.board"];

  /** Who is reading, and what the people of the Space are called; without them a line says "Someone". */
  const readPeople = async (): Promise<void> => {
    const [who, all] = await Promise.all([ctx.data.get("session.me").catch(() => null), ctx.data.get("session.principals").catch(() => null)]); // standard-ok: the history reads without names
    me = (who as { id?: string } | null)?.id ?? "";
    if (Array.isArray(all)) people = Object.fromEntries((all as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  };
  const readActivity = async (): Promise<void> => {
    const g = id();
    const mine = ++reading;
    try {
      const [v] = await Promise.all([ctx.data.get("goal.activity", { id: g }), me ? undefined : readPeople()]);
      if (!alive || g !== id() || mine !== reading) return;
      if (!v) throw new Error("no history");
      data.act = joinPages(data.act, v as Activity);
      ui.history = "";
    } catch { // standard-ok: the page says it could not be read and offers another try
      if (alive && g === id() && mine === reading) ui.history = "failed";
    }
  };
  const showEarlier = async (): Promise<void> => {
    const g = id();
    const before = data.act?.rows.at(-1)?.at;
    if (before === undefined || ui.history === "busy") return;
    ui.history = "busy";
    ui.notice = "";
    draw();
    try {
      const page = (await ctx.data.get("goal.activity.earlier", { id: g, before })) as Earlier;
      // when a newer page came in between and dropped the rows this one follows, it would leave a hole
      if (alive && g === id() && data.act?.rows.at(-1)?.at === before) data.act = addEarlier(data.act, page);
    } catch (e) {
      if (g === id()) ui.notice = (e as { sentence?: string }).sentence ?? "The earlier days could not be read. Try again.";
    }
    if (g !== id()) return;
    ui.history = "";
    draw();
  };

  async function reload(): Promise<void> {
    if (!alive) return;
    const g = id();
    await Promise.all([
      ...(ui.tab === "activity" ? [readActivity()] : []),
      ...names.map(async (q) => {
        try {
          const v = await ctx.data.get(q, { id: g });
          if (alive && g === id()) apply[q]!(v);
        } catch { // standard-ok: a failed read keeps what was shown
        }
      }),
    ]);
    await readCrew();
    if (tookPending && data.snap) {
      tookPending = false;
      try {
        await ctx.data.act("goal.assign", { id: g, piece: "follow", to: data.snap.owner });
        const v = await ctx.data.get("goal.pieces", { id: g });
        if (alive) data.pieces = v as Piece[];
      } catch { // standard-ok: the token is a test affordance; a failure leaves the plan as read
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
    if (data.snap?.stuck && !me) await readPeople(); // the two answers show only to the one who is asked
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
        // something happened in the goal while its history is open: the new rows come on top
        if (q === "goal.snap" && ui.tab === "activity" && data.act && ui.history !== "busy") void readActivity().then(draw);
      }),
    );
    loadedId = id();
  };

  /* ---------- doing ---------- */
  const open = (t: SurfaceTarget): void => void ctx.onOpen(t);
  const tell = (a: { type: string; [k: string]: unknown }): void => ctx.onAction(a);
  const act = async (name: string, input: Record<string, unknown>): Promise<void> => {
    try {
      await ctx.data.act(name, { id: id(), ...input });
    } catch { // standard-ok: a failed action is followed by a read that puts back what is true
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
    if (a === "answer") return void control("goal.answer", { task: b.dataset.task, key: k, ...(k === "cannot" ? { note: "Can't do this" } : {}) });
    if (a === "mine") return void ((ui.tab = "plan"), (ui.open[`check:${k}`] = true), draw());
    if (a === "crew" || a === "crew-close") {
      ui.crew = a === "crew";
      ui.crewFailed = "";
      draw();
    } else if (a === "crew-add") void addCrew(k);
    else if (a === "goal") open({ kind: "goal", id: id() });
    else if (a === "tab") {
      ui.tab = k as Tab;
      draw();
      if (k === "activity") void readActivity().then(draw);
    } else if (a === "earlier") void showEarlier();
    else if (a === "again") void readActivity().then(draw);
    else if (a === "fold") {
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
    }
    else if (a === "open") open({ kind: b.dataset.kind ?? "", id: k });
    else if (a === "editlim") {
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
    ui.notice = save && v === null && i.value.trim() ? (number ? "That is not a number. Type one like 3." : "That is not an amount. Type one like 20.") : "";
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
    const save = e.key === "Enter";
    if (!save && e.key !== "Escape") return;
    const t = e.target as Element | null;
    const close = t?.matches?.("[data-bud]") ? saveBudget : t?.matches?.("[data-lim]") ? saveRule : undefined;
    if (!close) return;
    // the field closes and its button has the keyboard: the same press must not open it again
    e.preventDefault();
    close(save);
  };
  const onFocusOut = (e: Event): void => {
    if (drawing) return;
    const t = e.target as Element | null;
    // another window or browser tab came in front: the field is still the one in use, and nobody said the number is finished
    if (t && t.ownerDocument?.activeElement === t) return;
    if (t?.matches?.("[data-bud]") && ui.budEdit) saveBudget(true);
    else if (t?.matches?.("[data-lim]") && ui.edit >= 0) saveRule(true);
  };
  /** A line that could not be saved goes back into its field, as it was typed. */
  const addLine = async (typed: string, input: Record<string, unknown>): Promise<void> => {
    const g = id();
    ui.notice = "";
    try {
      await ctx.data.act("goal.board.add", { id: g, ...input });
    } catch (e) {
      if (g !== id()) return;
      ui.line = typed;
      ui.notice = (e as { sentence?: string }).sentence ?? "The line could not be added. Try again.";
    }
    await reload();
  };
  const onSubmit = (e: Event): void => {
    const f = (e.target as Element | null)?.closest?.("[data-add]");
    if (!f) return;
    e.preventDefault();
    const i = f.querySelector("[data-addf]") as HTMLInputElement | null;
    const text = i?.value.trim() ?? "";
    if (!i || !text) return;
    i.value = i.defaultValue = ui.line = "";
    const kind = /\?$/.test(text) ? "question" : /^decided\b/i.test(text) ? "decision" : "fact";
    void addLine(text, { kind, text: kind === "decision" ? text.replace(/^decided:?\s*/i, "") : text });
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
        ui.history = "";
        ui.notice = ui.line = "";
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
