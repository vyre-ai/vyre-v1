// What a press or a key does in the Work surface: pick a tab, close, the plus menu, take control and give back, wake, the sign-in sheet, and typing in a terminal under control.
// Every effect is one `act` through ctx.data; what the surface tells the shell goes out through `emit` and `open`.
import { othersTerm } from "./html.ts";
import type { Item, Ui } from "./html.ts";
import { terminalKey } from "./keys.ts";
import { createLine } from "./line.ts";
import type { TermLine } from "./line.ts";
import type { LiveHandle } from "./liveview.ts";
import type { WorkState } from "./queries.ts";
import type { RealTabs, TabMove } from "./tabs.ts";

export interface Host {
  view(): string;
  state(): WorkState | null;
  /** Read again after a read that failed. */
  again(): void;
  ui: Ui;
  project(): string;
  find(id: string): Item | undefined;
  cur(): Item | undefined;
  /** Null when it failed. `unlicensed` hears the Space's own words when the reason is a missing license: trying again does not help then. */
  act<T>(name: string, input?: Record<string, unknown>, unlicensed?: (why: string) => void): Promise<T | null>;
  emit(a: { type: string; [k: string]: unknown }): void;
  open(t: { kind: string; id?: string }): void;
  paint(): void;
  /** Paint everything again, even when nothing in the state changed. */
  repaint(): void;
  watchTerm(): void;
  /** The line to type in, when it is on screen. */
  box(): HTMLInputElement | null;
  /** The next paint puts the cursor in the terminal's input. */
  wantTermFocus(): void;
  /** The live page, when it is on screen. */
  live(): LiveHandle | null;
  /** The tabs that are really open in the browsers. */
  tabs: RealTabs;
  /** Ask the Space for the state again: a browser that changes hands sends no news. */
  reread(): void;
}

/** A take-over on its way. */
interface Ask {
  /** Whether control was given; no, at once, when the person gave back meanwhile. */
  given: Promise<boolean>;
  cancelled: boolean;
  cancel(): void;
}

export function createHandlers(h: Host): { click(e: MouseEvent): void; keydown(e: KeyboardEvent): void; takeControl(): Promise<void>; giveBack(): Promise<void>; line: TermLine } {
  const { ui } = h;
  /** The take-overs on their way, each by its tab or terminal. */
  const asked = new Map<string, Ask>();
  /** The last take-over of each, also when it is over: an older one that is answered late leaves it alone. */
  const newest = new Map<string, Ask>();
  const line = createLine({
    ui,
    box: h.box,
    send: async (term, words, end) => (await h.act("work.term.input", { term, line: words, end })) !== null,
    asked: (term) => (ui.taking.has(term) ? (asked.get(term)?.given ?? null) : null),
    paint: h.paint,
  });
  async function takeControl(): Promise<void> {
    const tab = ui.active ?? "";
    const x = h.cur();
    if (asked.has(tab) || othersTerm(x)) return;
    ui.note = "";
    line.clear(ui.active);
    const where = h.project();
    // the keyboard goes to the page with the press; what is typed before the Space's yes waits for it
    const live = x?.web ? h.live() : null;
    live?.expect(true);
    if (x && !x.web) {
      // the line to type in is there at once: the news that control is ours comes later, and no letter may be lost until then
      ui.taking.add(x.id);
      ui.given.delete(x.id);
      h.wantTermFocus();
      h.paint();
    }
    let why = "";
    const answer = h.act<{ pass?: string; elsewhere?: true }>("work.control", { on: true, tab: ui.active ?? undefined }, (w) => (why = w));
    const yes = answer.then((r) => r !== null && !r.elsewhere);
    let stop = (): void => {};
    const stopped = new Promise<boolean>((done) => (stop = () => done(false)));
    const ask: Ask = {
      given: Promise.race([yes, stopped]),
      cancelled: false,
      cancel() {
        ask.cancelled = true;
        live?.expect(false);
        stop();
      },
    };
    asked.set(tab, ask);
    newest.set(tab, ask);
    const ok = await ask.given;
    if (ask.cancelled) {
      // given back while the Space was still thinking: a yes that comes now is handed back, and only that one
      if ((await yes) && newest.get(tab) === ask) await h.act("work.control", { project: where, on: false, tab: tab || undefined, only: true });
      return;
    }
    asked.delete(tab);
    if (where !== h.project()) return;
    if (ok) {
      if (live && live === h.live()) live.take((await answer)?.pass);
      if (x && (x.web || ui.taking.has(x.id))) ui.given.add(x.id);
      ui.back = null;
      h.emit({ type: "control", id: where });
    } else {
      live?.expect(false);
      ui.taking.delete(tab);
      if (ui.active === tab) ui.note = (await answer)?.elsewhere ? "Someone else is using this terminal." : why || "You could not take control. Try again.";
    }
    h.paint();
    if (ok && x?.web) h.reread();
  }
  const giveBack = async (): Promise<void> => {
    for (const a of asked.values()) a.cancel();
    asked.clear();
    ui.taking.clear();
    ui.given.clear();
    line.clear(ui.active);
    const x = h.cur();
    const where = h.project();
    const r = await h.act<{ note?: string }>("work.control", { on: false, tab: ui.active ?? undefined });
    if (where !== h.project()) return;
    if (r && x?.web) ui.back = x.id;
    ui.note = r?.note ?? "";
    h.emit({ type: "giveback", id: where });
    h.paint();
    if (x?.web) h.reread();
  };

  /** Puts a tab or a terminal in front; one that sleeps wakes. */
  const bring = (id: string): void => {
    const x = h.find(id);
    if (!x) return;
    ui.active = id;
    ui.note = "";
    ui.waking = null;
    if (x.web && x.asleep !== undefined) {
      ui.waking = id;
      h.paint();
      void h.act("work.wake", { tab: id }, (why) => {
        if (ui.active !== id) return;
        ui.note = why;
        h.paint();
      });
      return;
    }
    h.watchTerm();
    h.paint();
  };
  /** A press on a browser's own tabs: that browser comes in front, and without the controls they are taken first. */
  const onTabs = (row: string, m: TabMove): void => {
    bring(row);
    const live = h.live();
    if (!live) return;
    // taking the controls empties what was kept, so the move comes after it
    if (!h.state()?.control) void takeControl();
    if (m.do === "use") h.tabs.going(row, m.id);
    live.tab(m);
    h.paint();
  };

  const click = (e: MouseEvent): void => {
    if (h.view() === "list") {
      const b = (e.target as Element).closest<HTMLElement>("[data-a=wopen]");
      if (b) h.open({ kind: "work", id: b.dataset["id"] ?? "" });
      return;
    }
    const tgt = e.target as Element;
    if (tgt.closest("[data-a=wagain]")) return h.again();
    const state = h.state();
    if (!state) return;
    if (ui.menu && !tgt.closest(".w-menu,[data-a=wplus]")) {
      ui.menu = false;
      if (!tgt.closest("[data-a]")) return h.paint();
    }
    const b = tgt.closest<HTMLElement>("[data-a]");
    if (!b) {
      if (tgt.closest(".w-pg,.g-term") && !state.control && !state.asleep) void takeControl();
      return;
    }
    const a = b.dataset["a"],
      d = b.dataset["id"] ?? "";
    const tab = ui.active ?? undefined;
    switch (a) {
      case "wtab": {
        const own = b.dataset["tab"];
        if (own === undefined || h.tabs.of(d)?.find((t) => t.id === own)?.front) return bring(d);
        return onTabs(d, { do: "use", id: own });
      }
      case "wx":
        e.stopPropagation();
        if (b.dataset["tab"] !== undefined) return onTabs(d, { do: "close", id: b.dataset["tab"] });
        void h.act("work.close", { tab: d }).then(() => h.emit({ type: "close", id: d }));
        return;
      case "wplus":
        ui.menu = !ui.menu;
          return h.paint();
      case "wnew": {
        ui.menu = false;
        ui.note = "";
        const x = h.cur();
        const open = x?.web ? x : state.tabs[0];
        if (open?.page.kind === "live") return open.asleep === undefined ? onTabs(open.id, { do: "new" }) : bring(open.id);
        h.paint();
        let why = "";
        void h.act<{ id: string }>("work.new", { kind: "tab" }, (w) => (why = w)).then((r) => {
          if (r) ui.active = r.id;
          else ui.note = why || "The browser did not open. Try again.";
          h.paint();
        });
        return;
      }
      case "wnewterm": {
        ui.menu = false;
        ui.note = "";
        h.wantTermFocus();
        let why = "";
        void h.act<{ id: string }>("work.new", { kind: "term" }, (w) => (why = w)).then((r) => {
          if (r) ui.active = r.id;
          else ui.note = why || "The terminal did not open. Try again.";
          h.watchTerm();
          h.repaint();
        });
        return;
      }
      case "whand":
        return void (state.control ? giveBack() : takeControl());
      case "wgive":
        return void giveBack();
      case "wchat":
        // the panel of an agent opens the chat with that agent, the panel of a project its room
        return h.open({ kind: h.project().startsWith("agt_") ? "agent" : "room", id: h.project() });
      case "wwake":
        void h.act("work.wake", {}, (why) => {
          ui.note = why;
          h.repaint();
        }).then(() => h.emit({ type: "wake", id: h.project() }));
        return;
      case "wsignin":
        void h.act("work.signin", { tab, how: "here" }).then(() => h.paint());
        return;
      case "wmychrome":
        void h.act<{ note?: string }>("work.signin", { tab, how: "mychrome" }).then((r) => {
          ui.note = r?.note ?? "";
          h.emit({ type: "mychrome", id: h.project() });
          h.paint();
        });
        return;
    }
  };

  const keydown = (e: KeyboardEvent): void => {
    if (h.view() === "list") return;
    const tgt = e.target as HTMLElement;
    if (tgt.dataset?.["lost"] && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key.length === 1 || e.key === "Enter")) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.key === "Escape" && ui.menu) {
      ui.menu = false;
      return h.paint();
    }
    if ((e.key === "Enter" || e.key === " ") && tgt.getAttribute && tgt.getAttribute("role") === "tab") {
      e.preventDefault();
      tgt.click();
      return;
    }
    if (tgt.dataset && tgt.dataset["in"] === "term" && !e.isComposing) {
      const inp = tgt as HTMLInputElement;
      const x = h.cur();
      if (!x || x.web) return;
      if (e.key === "Enter") return line.enter(x.id, inp);
      const marked = !line.cameBack(x.id, inp) && (inp.selectionStart !== inp.selectionEnd || String(getSelection() ?? "") !== "");
      const key = terminalKey(e, { empty: inp.value === "", partly: line.partly(x.id), copies: marked && !/Mac|iP/.test(navigator.platform) });
      if (key === null) return;
      e.preventDefault();
      e.stopPropagation(); // the key is the terminal's: Esc does not also close something, Ctrl+K does not also open something
      line.press(x.id, inp, key);
    }
  };
  return { click, keydown, takeControl, giveBack, line };
}
