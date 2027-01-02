// Work (L57): a project's one browser and its terminals, filling the window. Ported from prototypes/next-proc/work.js: same DOM, same CSS (work.css), same words.
// A tab strip (pages and terminals, folding to icons when narrow, a plus, the hand), the address row, the page or the terminal, the agent's pointer, and the capsule with one line.
// The surface reads and acts only through ctx.data (queries.ts); the live picture is the one thing that arrives as frames (liveview.ts).
import { esc } from "../esc.ts";
import { normalizeStart, still, token } from "./start.ts";
import { createHandlers } from "./handlers.ts";
import { stopLetters } from "./line.ts";
import { graft } from "./graft.ts";
import { createLiveSlot } from "./liveslot.ts";
import { createPointer } from "./pointer.ts";
import type { LiveHandle } from "./liveview.ts";
import { createRealTabs, createStripScroll } from "./tabs.ts";
import { followTerm } from "./term-feed.ts";
import { forget, keepState, keepTerm, seenState, seenTerm } from "./kept.ts";
import { closingWords, agentName, capOf as capOfV, face as faceV, listHtml as listHtmlV, mainHtml as mainHtmlV, pageHtml, stripHtml as stripHtmlV, termLinesHtml, typesIn } from "./html.ts";
import type { Item, Vw } from "./html.ts";
import type { ListRow, Pointer, TermView, WorkState } from "./queries.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";

const FAILED = `<div class="w-asleep" role="alert"><p>Couldn't load this.</p><button class="w-btn" data-a="wagain">Try again</button></div>`;

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx: SurfaceCtx = { ...ctx0 };
  let gone = false;
  let state: WorkState | null = null;
  let termView: TermView | null = null;
  let listData: { line: string; rows: ListRow[] } | null = null;
  let offState: (() => void) | null = null;
  let offTerm: (() => void) | null = null;
  let termKey = "";
  let booted = false;
  /** The product has answered (even with nothing): an empty answer says so in one quiet line, before that the screen is blank. */
  let heard = false;
  /** The last read failed and there is no earlier answer to keep on screen. */
  let failed = false;
  let lastSig = "";
  let lastPage = "";
  let focusTerm = false;
  const ui = { active: null as string | null, menu: false, waking: null as string | null, note: "", taking: new Set<string>(), given: new Set<string>(), back: null as string | null, unsent: new Map<string, { count: number; hidden: boolean }>(), echo: new Map<string, string>() };

  const view = (): string => (ctx.view === "list" ? "list" : "work");
  const project = (): string => ctx.id ?? "calls";
  const start = (): string[] => normalizeStart(ctx.start);
  const quiet = (): boolean => still(start());

  el.classList.add("v2", "v2-work");
  el.dataset["theme"] = ctx.theme;

  /* ---------- reading the state ---------- */
  /** The state as the item in front has it: control is of that one tab or terminal, where the product says so. */
  const front = (): WorkState | null => {
    const t = cur();
    const held = t && ui.given.has(t.id) ? true : t && ui.back === t.id ? false : t?.held;
    return state && held !== undefined && held !== state.control ? { ...state, control: held } : state;
  };
  const vw = (): Vw => ({ state: front(), ui, cur: cur(), real: real.of, termView, listData, now: () => ctx.now() });
  const capOf = (t: Item | undefined) => capOfV(vw(), t);
  const face = (k: string | undefined, s: number, st: string): string => faceV(vw(), k, s, st);
  const stripHtml = (): string => stripHtmlV(vw());
  const mainHtml = (): string => mainHtmlV(vw());
  const listHtml = (): string => listHtmlV(vw());
  const items = (): Item[] => (state ? [...state.tabs.map((t) => ({ ...t, web: true as const })), ...state.terms.map((x) => ({ ...x, web: false as const }))] : []);
  const find = (id: string | null): Item | undefined => items().find((t) => t.id === id);
  const cur = (): Item | undefined => find(ui.active);
  const zz = (t: Item): boolean => !!state && (state.asleep || (t.web ? !!t.asleep : !!t.finished));

  /* ---------- painting ---------- */
  const q = <E extends Element = HTMLElement>(sel: string): E | null => el.querySelector<E>(sel);

  const fold = (): void => {
    const tabs = el.querySelectorAll<HTMLElement>(".w-tab");
    tabs.forEach((n) => n.classList.remove("sm"));
    tabs.forEach((n) => {
      const tt = n.querySelector<HTMLElement>(".w-tt");
      if (n.offsetWidth <= 44 || (tt && !n.classList.contains("on") && tt.scrollWidth > tt.clientWidth)) n.classList.add("sm");
    });
  };

  const sigOf = (): string => {
    const s = front();
    if (!s) return "none";
    const t = cur();
    const cap = capOf(t);
    return JSON.stringify([view(), ctx.theme, s.asleep, s.since, s.control, ui.active, ui.menu, ui.waking, ui.note, [...ui.taking], s.tabs.map((a) => [a.id, real.of(a.id), a.title, a.url, a.icon, a.agent, a.working, a.asleep, a.signin, a.page.kind, a.page.kind === "stand-in" ? a.page.page : ""]), s.terms.map((x) => [x.id, x.name, x.agent, x.running, x.minutes, x.finished, x.theirs, closingWords(x, ctx.now())]), cap ? [cap.face, cap.tone] : null, cap ? 1 : 0]);
  };

  const liveFor = (t: Item | undefined): LiveHandle | null => {
    if (state && !state.asleep && t && t.web && t.page.kind === "live" && ui.waking !== t.id) return live.show(t.id, !!front()?.control);
    live.drop();
    return null;
  };

  const full = (): void => {
    const pg = q(".w-pg");
    const to = q(".g-tout");
    const pgTop = pg ? pg.scrollTop : 0;
    const pinned = !to || to.scrollHeight - to.scrollTop - to.clientHeight < 48;
    const was = q<HTMLInputElement>("[data-in=term]");
    const wasFor = was?.dataset["term"];
    line.keep(was);
    live.address.keep();
    scroll.keep();
    const caret = was?.matches(":focus") && wasFor === ui.active ? [was.selectionStart, was.selectionEnd] : null; // someone is typing: the cursor, or what is selected, goes back as it was
    const hands = caret !== null || !!q(".g-term[data-lost]:focus");
    const shown = live.now();
    const inPage = !!shown && shown.el === document.activeElement; // the keyboard is in the page: it stays there
    const html = view() === "list" ? listHtml() : !state ? `<div class="w-root">${failed ? FAILED : heard ? '<div class="w-asleep"><p>Nothing to show here yet</p></div>' : ""}</div>` : `<div class="w-root" data-wid="${esc(project())}">${stripHtml()}${mainHtml()}</div>`;
    // the picture stays in the page while the rest is drawn again; where the new page has no place for it, all of it is drawn
    if (!graft(el, html, shown?.el)) el.innerHTML = html; // standard-ok: markup from html.ts, every value esc()'d there
    if (view() === "list" || !state) return;
    fold();
    scroll.put();
    const t = cur();
    const h = liveFor(t);
    const g = q(".w-pg");
    if (shown && shown.el !== h?.el) shown.el.remove();
    if (h && g) {
      g.classList.add("g-live");
      if (h.el.parentElement !== g) g.appendChild(h.el);
      if (inPage) h.el.focus({ preventScroll: true });
    } else if (g) g.scrollTop = pgTop;
    lastPage = t && t.web && t.page.kind === "stand-in" ? pageHtml(t) : "";
    const out = q(".g-tout");
    if (out) out.scrollTop = pinned ? out.scrollHeight : 0;
    const inp = q<HTMLInputElement>("[data-in=term]");
    if (!inp && t && !t.web) line.drop(t.id);
    if (inp) {
      line.put(inp);
      if (focusTerm || hands) {
        inp.focus();
        if (caret !== null) inp.setSelectionRange(caret[0]!, caret[1]!);
        focusTerm = false;
      }
    } else if (hands) stopLetters(q(".g-term"));
    live.address.put();
    pointer.place(false);
  };

  const patch = (): void => {
    const t = cur();
    const cap = capOf(t);
    const ct = q(".w-ct");
    if (ct && cap && ct.textContent !== cap.text) {
      ct.textContent = cap.text;
      if (ct.tagName === "SPAN") ct.title = cap.text;
    }
    if (t && t.web && t.page.kind === "stand-in") {
      const html = pageHtml(t);
      const pg = q("[data-pg]");
      if (pg && html !== lastPage && !t.signin) {
        const top = pg.scrollTop;
        pg.innerHTML = html; // standard-ok: markup from html.ts, every value esc()'d there
        pg.scrollTop = top;
        lastPage = html;
      }
    }
    if (t && !t.web) {
      const out = q(".g-tout");
      if (out) {
        const pinned = out.scrollHeight - out.scrollTop - out.clientHeight < 48;
        const prompt = out.querySelector(".g-prompt");
        Array.from(out.children).forEach((c) => {
          if (c !== prompt) c.remove();
        });
        const running = t.running && !t.finished;
        const html = termLinesHtml(termView, typesIn(vw(), t.id), running, ui.echo.get(t.id)) + (t.finished ? `<div class="g-fin">${esc(t.finished)}</div>` : "");
        if (prompt) prompt.insertAdjacentHTML("beforebegin", html); // standard-ok: markup from html.ts, every value esc()'d there
        else out.insertAdjacentHTML("beforeend", html); // standard-ok: markup from html.ts, every value esc()'d there
        if (pinned) out.scrollTop = out.scrollHeight;
      }
    }
    pointer.place(true);
  };

  const paint = (): void => {
    if (gone) return;
    const sig = sigOf();
    if (sig !== lastSig || view() === "list") {
      lastSig = sig;
      full();
    } else patch();
  };

  const real = createRealTabs(paint);
  const scroll = createStripScroll(el);
  const pointer = createPointer({ root: el, vw, face, quiet: () => still(start()) });

  /* ---------- data in ---------- */
  const emit = (a: { type: string; [k: string]: unknown }): void => ctx.onAction(a);
  const act = async <T,>(name: string, input: Record<string, unknown> = {}, unlicensed?: (why: string) => void): Promise<T | null> => {
    try {
      return (await ctx.data.act(name, { project: project(), ...input })) as T;
    } catch (e) {
      const { code, sentence } = e as { code?: string; sentence?: string };
      if (code === "permission.license_required" && sentence) unlicensed?.(sentence);
      return null;
    }
  };

  const watchTerm = (): void => {
    const t = cur();
    const key = t && !t.web ? `${project()}:${t.id}` : "";
    if (key === termKey) return;
    termKey = key;
    offTerm?.();
    offTerm = null;
    termView = key && t ? seenTerm(t.id) : null;
    if (t && termView) line.screen(t.id, termView.lines.map((l) => l[1]));
    if (!key || !t) return;
    offTerm = followTerm(ctx.data, { project: project(), term: t.id }, (v) => {
      if (gone || key !== termKey) return;
      termView = v;
      keepTerm(t.id, v);
      line.prompt(t.id, v.hidden);
      line.screen(t.id, v.lines.map((l) => l[1]));
      paint();
    });
  };

  const boot = (): void => {
    booted = true;
    const s = state!;
    const st = start();
    const all = items();
    const n = token(st, "tab");
    if (n && n !== true) {
      const a = all[Number(n) - 1];
      if (a) ui.active = a.id;
    }
    if (token(st, "term") && s.terms[0]) ui.active = s.terms[0].id;
    if (token(st, "done")) ui.active = s.terms.find((x) => x.id === "x1")?.id ?? ui.active;
    if (token(st, "sleeptab")) {
      const z = s.tabs.find((a) => a.asleep);
      if (z) {
        ui.active = z.id;
        ui.waking = z.id;
      }
    }
    if (token(st, "signin")) {
      const z = s.tabs.find((a) => a.signin);
      if (z) ui.active = z.id;
    }
    if (token(st, "ctl") === "me" && !front()?.control) void takeControl();
  };

  const onState = (v: unknown): void => {
    if (gone) return;
    if (v && (v as { failed?: true }).failed) {
      // what is on screen stays; with nothing there yet, it says so
      if (state) return;
      failed = true;
      lastSig = "";
      return paint();
    }
    failed = false;
    heard = true;
    state = (v ?? null) as WorkState | null;
    if (state) keepState(project(), state);
    else forget(project());
    if (!state) {
      lastSig = "";
      return paint();
    }
    if (!find(ui.active)) ui.active = items()[0]?.id ?? null;
    real.keep(state.tabs.filter((t) => t.asleep === undefined).map((t) => t.id));
    if (ui.waking) {
      const z = state.tabs.find((a) => a.id === ui.waking);
      if (!z || !z.asleep) ui.waking = null;
    }
    for (const id of ui.taking) if (find(id)?.held ?? state.control) for (const s of [ui.taking, ui.given]) s.delete(id);
    for (const id of ui.given) if (find(id)?.held) ui.given.delete(id);
    if (ui.back && !find(ui.back)?.held) ui.back = null;
    if (!booted) boot();
    watchTerm();
    paint();
  };

  /** A new watch in place of the old one, so an answer that was on its way before cannot come after it. */
  const reread = (): void => {
    if (gone || view() === "list") return;
    offState?.();
    offState = ctx.data.watch("work.state", { project: project(), start: start() }, onState);
  };
  const subscribe = (): void => {
    offState?.();
    offState = null;
    offTerm?.();
    offTerm = null;
    termKey = "";
    termView = null;
    if (view() === "list") {
      void Promise.resolve(ctx.data.get("work.list", {})).then((d) => {
        if (gone) return;
        heard = true;
        listData = (d ?? null) as { line: string; rows: ListRow[] } | null;
        lastSig = "";
        paint();
      });
      return;
    }
    const seen = state ? null : seenState(project());
    if (seen) {
      state = seen;
      heard = true;
      ui.active = items()[0]?.id ?? null;
      watchTerm();
    }
    reread();
  };

  /* ---------- presses and keys ---------- */
  const { click, keydown, takeControl, line } = createHandlers({
    view,
    state: front,
    again: subscribe,
    ui,
    project,
    find,
    cur,
    act,
    emit,
    open: (t) => ctx.onOpen(t),
    paint,
    repaint: () => {
      lastSig = "";
      paint();
    },
    watchTerm,
    box: () => q<HTMLInputElement>("[data-in=term]"),
    wantTermFocus: () => {
      focusTerm = true;
    },
    live: () => live.now(),
    tabs: real,
    reread,
  });

  const live = createLiveSlot({
    root: el,
    control: () => !!front()?.control,
    takeControl,
    tabs: real,
    stream: (id, control, on) => ctx.data.stream("work.frames", { project: project(), tab: id, control }, on),
    later: (ms, fn) => ctx.later(ms, fn),
    note: (text, lost) => {
      ui.note = text;
      if (lost) ui.given.clear(); // whether the controls are still theirs is asked again
      paint();
      if (lost) reread();
    },
  });

  el.addEventListener("click", click);
  el.addEventListener("keydown", keydown);
  el.addEventListener("input", line.mask);
  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver === "function") {
    ro = new ResizeObserver(() => {
      if (!gone && state && view() === "work") fold();
    });
    ro.observe(el);
  }
  subscribe();
  full();

  return {
    update(next: Partial<SurfaceCtx>): void {
      if (gone) return;
      const was = { id: ctx.id, view: ctx.view, data: ctx.data };
      ctx = { ...ctx, ...next };
      if (next.theme) el.dataset["theme"] = next.theme;
      if (ctx.id !== was.id || ctx.view !== was.view || ctx.data !== was.data) {
        Object.assign(ui, { active: null, menu: false, waking: null, note: "", taking: new Set<string>(), given: new Set<string>(), back: null });
        line.reset();
        state = null;
        failed = false;
        heard = false;
        booted = false;
        lastSig = "";
        live.drop();
        real.keep([]);
        subscribe();
      }
      lastSig = "";
      paint();
    },
    say(): boolean {
      return false;
    },
    hint(): string {
      const t = cur();
      return t && t.agent ? `Ask ${agentName(t.agent)} to open a page` : "Ask for a page or a command";
    },
    unmount(): void {
      gone = true;
      offState?.();
      offTerm?.();
      ro?.disconnect();
      el.removeEventListener("click", click);
      el.removeEventListener("keydown", keydown);
      el.removeEventListener("input", line.mask);
      live.dispose();
      el.classList.remove("v2", "v2-work");
      delete el.dataset["theme"];
      el.innerHTML = "";
    },
  };
}
