// The parts of Settings that are their own module: each reads, draws and answers its own presses, so two people can build two parts without touching the same lines.
// A part draws into one page (`page`); its presses are data-a="<prefix>-<name>" and its fields data-in="<prefix>-<key>".
import type { Dyn } from "./dyn.ts";
import type { LiveMap } from "../provider/types.ts";

/** What a part is given: reads and writes through the data door, and the pieces the page draws with. Everything from data goes through esc() before it is drawn. */
export interface Part {
  ask(query: string, input?: unknown): Promise<Dyn>;
  act(name: string, input?: unknown): Promise<Dyn>;
  redraw(): void;
  nonce(): string;
  fmtAt(at: number): string;
  /** The time by the host's clock. */
  now(): number;
  /** Puts words on the clipboard; rejects where that is refused. */
  copy(text: string): Promise<unknown>;
  /** One line of the page; cls "g" is grey. */
  L(html: string, cls?: string): string;
  /** A word you can press. */
  pw(label: string, action: string, attrs?: string, cls?: string): string;
  /** A button; cls "pri" is the main one. */
  btn(label: string, action: string, attrs?: string, cls?: string): string;
  inp(key: string, placeholder: string, value: string, type?: string): string;
}

export interface Own {
  /** Reads what the part shows. A person who may not read it gets "" from html(). Never throws. */
  load(): Promise<void>;
  html(): string;
  press(name: string, id: string): void;
  input(key: string, value: string): void;
}

export type Maps = { get?: Record<string, LiveMap>; act?: Record<string, LiveMap> };

export interface OwnDef { page: string; prefix: string; make(c: Part): Own }

/** The parts given, ready to draw and to be pressed. A part is read the first time its page is drawn, not before. */
export function makeOwnParts(c: Part, defs: readonly OwnDef[]) {
  const parts = defs.map((d) => ({ ...d, own: d.make(c), read: false }));
  const find = (action: string) => parts.find((p) => action.startsWith(`${p.prefix}-`));
  return {
    html(page: string): string {
      return parts.filter((p) => p.page === page).map((p) => {
        if (!p.read) { p.read = true; void p.own.load(); }
        return p.own.html();
      }).join("");
    },
    /** True when the press was one of these parts'. */
    press(action: string, id: string): boolean {
      const p = find(action);
      p?.own.press(action.slice(p.prefix.length + 1), id);
      return p !== undefined;
    },
    input(key: string, value: string): boolean {
      const p = find(key);
      p?.own.input(key.slice(p.prefix.length + 1), value);
      return p !== undefined;
    },
    /** After something changed elsewhere, what was read is read again when next drawn. */
    stale(): void { for (const p of parts) p.read = false; },
  };
}
