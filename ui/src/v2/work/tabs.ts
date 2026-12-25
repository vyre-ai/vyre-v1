// The tabs that are really open in an agent's browser, as the live view tells them (images/space-browser/browserd/tabs.ts), kept for the strip. Every browser is one row of the state; its tabs stand in that row's place.
// Up go {t:"tab",do:"new"|"use"|"close",id?} and down comes {t:"tabs",tabs:[{id,title,front}]}.

export interface RealTab {
  id: string;
  /** "" for a page without a name: a new tab */
  title: string;
  front: boolean;
}
export type TabMove = { do: "new" } | { do: "use" | "close"; id: string };

export interface RealTabs {
  /** The tabs of a browser, the one a person just pressed in front; undefined until they are known. */
  of(row: string): RealTab[] | undefined;
  told(row: string, tabs: RealTab[]): void;
  /** A tab was pressed: it is shown in front until the browser has answered. */
  going(row: string, id: string): void;
  /** No move is on its way any more: the browser's own word counts. */
  settled(): void;
  /** Only these browsers are still open. */
  keep(rows: string[]): void;
}

/** The list in a message of the live view; what is no tab is left out. */
export function tabsIn(m: { tabs?: unknown }): RealTab[] {
  if (!Array.isArray(m.tabs)) return [];
  return (m.tabs as Array<Partial<RealTab> | null>).flatMap((t) => (t && typeof t.id === "string" ? [{ id: t.id, title: typeof t.title === "string" ? t.title : "", front: t.front === true }] : []));
}

export function createRealTabs(changed: () => void): RealTabs {
  const known = new Map<string, RealTab[]>();
  let going: { row: string; id: string } | null = null;
  return {
    of(row) {
      const list = known.get(row);
      const id = going?.row === row ? going.id : null;
      return id !== null && list?.some((t) => t.id === id) ? list.map((t) => ({ ...t, front: t.id === id })) : list;
    },
    told(row, tabs) {
      // the browser puts the front one first; in the strip every tab keeps its place, and a new one comes last
      const place = new Map((known.get(row) ?? []).map((t, i) => [t.id, i]));
      const at = (t: RealTab): number => place.get(t.id) ?? place.size;
      if (tabs.length) known.set(row, [...tabs].sort((a, b) => at(a) - at(b)));
      else known.delete(row);
      changed();
    },
    going(row, id) {
      going = { row, id };
    },
    settled() {
      if (!going) return;
      going = null;
      queueMicrotask(changed); // this can be said in the middle of a paint
    },
    keep(rows) {
      for (const row of [...known.keys()]) if (!rows.includes(row)) known.delete(row);
    },
  };
}

/** Keeps the strip where it was scrolled to over a paint, and brings the tab in front in sight when that is another one. The open menu stays inside the panel. */
export function createStripScroll(root: HTMLElement): { keep(): void; put(): void } {
  let left = 0;
  let shown = "";
  const strip = (): HTMLElement | null => root.querySelector<HTMLElement>(".w-tl");
  return {
    keep() {
      left = strip()?.scrollLeft ?? left;
    },
    put() {
      const menu = root.querySelector<HTMLElement>(".w-menu");
      const over = menu ? menu.getBoundingClientRect().right - root.getBoundingClientRect().right + 8 : 0;
      if (menu && over > 0) menu.style.left = `${menu.offsetLeft - over}px`;
      const tl = strip();
      if (!tl) return;
      tl.scrollLeft = left;
      const on = tl.querySelector<HTMLElement>(".w-tab.on");
      const which = `${on?.dataset["id"] ?? ""} ${on?.dataset["tab"] ?? ""}`;
      if (!on || which === shown) return;
      shown = which;
      const a = on.getBoundingClientRect();
      const b = tl.getBoundingClientRect();
      if (a.left < b.left) tl.scrollLeft += a.left - b.left;
      else if (a.right > b.right) tl.scrollLeft += a.right - b.right;
    },
  };
}
