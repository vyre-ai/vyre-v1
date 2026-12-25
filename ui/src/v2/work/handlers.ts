// What a press or a key does in the Work surface: pick a tab, close, the plus menu, take control and give back, wake, the sign-in sheet, and typing in a terminal under control.
// Every effect is one `act` through ctx.data; what the surface tells the shell goes out through `emit` and `open`.
import type { Item, Ui } from "./html.ts";
import { createLine } from "./line.ts";
import type { TermLine } from "./line.ts";
import type { WorkState } from "./queries.ts";

export interface Host {
  view(): string;
  state(): WorkState | null;
  /** Read again after a read that failed. */
  again(): void;
  ui: Ui;
  project(): string;
  find(id: string): Item | undefined;
  cur(): Item | undefined;
  act<T>(name: string, input?: Record<string, unknown>): Promise<T | null>;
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
}

export function createHandlers(h: Host): { click(e: MouseEvent): void; keydown(e: KeyboardEvent): void; takeControl(): Promise<void>; giveBack(): Promise<void>; line: TermLine } {
  const { ui } = h;
  /** The take-over that is on its way: whether control was given. */
  let asked: Promise<boolean> | null = null;
  const line = createLine({
    ui,
    box: h.box,
    send: async (term, words) => (await h.act("work.term.input", { term, line: words })) !== null,
    asked: (term) => (ui.taking === term ? asked : null),
    paint: h.paint,
  });
  async function takeControl(): Promise<void> {
    if (asked) return;
    ui.note = "";
    line.clear(ui.active);
    const x = h.cur();
    const where = h.project();
    if (x && !x.web) {
      // the line to type in is there at once: the news that control is ours comes later, and no letter may be lost until then
      ui.taking = x.id;
      ui.given = null;
      h.wantTermFocus();
      h.paint();
    }
    asked = h.act("work.control", { on: true, tab: ui.active ?? undefined }).then((r) => r !== null);
    const ok = await asked;
    asked = null;
    if (where !== h.project()) return;
    if (ok) {
      ui.given = ui.taking;
      h.emit({ type: "control", id: where });
    } else {
      ui.taking = null;
      ui.note = "You could not take control. Try again.";
    }
    h.paint();
  }
  const giveBack = async (): Promise<void> => {
    ui.taking = null;
    ui.given = null;
    line.clear(ui.active);
    const r = await h.act<{ note?: string }>("work.control", { on: false, tab: ui.active ?? undefined });
    ui.note = r?.note ?? "";
    h.emit({ type: "giveback", id: h.project() });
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
      ui.sub = false;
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
        const t0 = h.find(d);
        if (!t0) return;
        ui.active = d;
        ui.note = "";
        if (t0.web && t0.asleep) {
          ui.waking = d;
          h.paint();
          void h.act("work.wake", { tab: d });
          return;
        }
        ui.waking = null;
        h.watchTerm();
        h.paint();
        return;
      }
      case "wx":
        e.stopPropagation();
        void h.act("work.close", { tab: d }).then(() => h.emit({ type: "close", id: d }));
        return;
      case "wplus":
        ui.menu = !ui.menu;
        ui.sub = false;
        return h.paint();
      case "wsub":
        ui.sub = true;
        return h.paint();
      case "wsubx":
        ui.sub = false;
        return h.paint();
      case "wnew":
        ui.menu = false;
        void h.act<{ id: string }>("work.new", { kind: "tab" }).then((r) => {
          if (r) ui.active = r.id;
          h.paint();
        });
        return;
      case "wnewterm":
        ui.menu = false;
        h.wantTermFocus();
        void h.act<{ id: string }>("work.new", { kind: "term" }).then((r) => {
          if (r) ui.active = r.id;
          h.watchTerm();
          h.repaint();
        });
        return;
      case "wrest":
        ui.menu = false;
        ui.sub = false;
        void h.act<{ id: string }>("work.restore", { index: Number(b.dataset["i"]) }).then((r) => {
          if (r) ui.active = r.id;
          h.paint();
        });
        return;
      case "whand":
        return void (state.control ? giveBack() : takeControl());
      case "wgive":
        return void giveBack();
      case "wchat":
        return h.open({ kind: "room", id: h.project() });
      case "wwake":
        void h.act("work.wake", {}).then(() => h.emit({ type: "wake", id: h.project() }));
        return;
      case "wreload":
        void h.act("work.reload", { tab });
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
    if (e.key === "Escape" && ui.menu) {
      ui.menu = false;
      ui.sub = false;
      return h.paint();
    }
    if ((e.key === "Enter" || e.key === " ") && tgt.getAttribute && tgt.getAttribute("role") === "tab") {
      e.preventDefault();
      tgt.click();
      return;
    }
    if (e.key === "Enter" && tgt.dataset && tgt.dataset["in"] === "term") {
      const inp = tgt as HTMLInputElement;
      const x = h.cur();
      if (x && !x.web) line.enter(x.id, inp);
    }
  };
  return { click, keydown, takeControl, giveBack, line };
}
