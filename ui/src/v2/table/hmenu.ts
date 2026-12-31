// The small menu on a column header: sort both ways, hide the column, the caller's own items, and one plain note about the column.
import { el } from "./draw.ts";
import type { Host } from "./host.ts";
import type { MenuItem, TableColumn } from "./types.ts";

export interface HeaderMenu {
  open(ci: number): void;
  close(returnFocus?: boolean): void;
  pick(key: string): void;
  isOpen(): boolean;
}

export function createMenu(h: Host, sortTo: (key: string, dir: 1 | -1) => void): HeaderMenu {
  const m = h.m;
  const menu = (): HTMLElement | null => h.root.querySelector<HTMLElement>(".tb-menu");

  const itemsOf = (c: TableColumn, ci: number): MenuItem[] => {
    const own = m.opts.menuItems?.(c) ?? [];
    const std: MenuItem[] = [
      { key: "sort-asc", label: "Sort first to last" },
      { key: "sort-desc", label: "Sort last to first" },
    ];
    if (ci > 0) std.push({ key: "hide", label: "Hide this column" });
    return [...std, ...own];
  };

  const close = (returnFocus = false): void => {
    const was = m.menu;
    if (was === null) return;
    m.menu = null;
    menu()?.remove();
    h.render();
    if (returnFocus) h.frame().head.querySelector<HTMLElement>(`.tb-hm[data-c="${was}"]`)?.focus();
  };

  const open = (ci: number): void => {
    const c = m.cols[ci];
    if (!c) return;
    if (m.menu === ci) return close(true);
    menu()?.remove();
    m.menu = ci;
    h.render();
    const anchor = h.frame().head.querySelector<HTMLElement>(`.tb-hm[data-c="${ci}"]`);
    const box = el("div", "tb-menu");
    box.setAttribute("role", "menu");
    box.setAttribute("data-closes", `.tb-hm.on[data-c="${ci}"]`);
    box.setAttribute("aria-label", `${c.title} column`);
    for (const it of itemsOf(c, ci)) {
      const b = el("button", "tb-mi", it.label);
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.dataset["a"] = "mi";
      b.dataset["k"] = it.key;
      box.append(b);
    }
    if (c.menuNote) box.append(el("p", "tb-mn", c.menuNote));
    h.root.append(box);
    if (anchor) {
      const rr = h.root.getBoundingClientRect();
      const ar = anchor.getBoundingClientRect();
      box.style.top = `${Math.round(ar.bottom - rr.top + 4)}px`;
      box.style.left = `${Math.round(Math.max(0, Math.min(ar.left - rr.left, rr.width - box.offsetWidth - 8)))}px`;
    }
    box.addEventListener("keydown", (e) => {
      const items = [...box.querySelectorAll<HTMLElement>(".tb-mi")];
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      }
    });
    box.querySelector<HTMLElement>(".tb-mi")?.focus();
  };

  const pick = (key: string): void => {
    const ci = m.menu;
    const c = ci === null ? undefined : m.cols[ci];
    if (!c) return;
    if (key === "sort-asc" || key === "sort-desc") {
      close();
      sortTo(c.key, key === "sort-asc" ? 1 : -1);
    } else if (key === "hide") {
      m.menu = null;
      menu()?.remove();
      m.hidden.add(c.key);
      h.render();
      m.opts.onHide?.(c.key);
    } else {
      close(true);
      m.opts.onMenu?.(key, c);
    }
  };

  return { open, close, pick, isOpen: () => m.menu !== null };
}
