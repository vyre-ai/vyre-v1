// A dropdown in our own look, for surfaces that draw with strings. The button stands in for a <select>: it has data-in and value,
// and fires a bubbling "change" when something else is chosen, so a surface's typing handler reads it as it read the select.
import { esc } from "./esc.ts";

export type PickOption = readonly [value: string, label: string];

const TICK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** `key` is the data-in name, `label` is what the choice is about. `attrs` is extra HTML the surface already escaped. */
export function pickHtml(o: { key: string; label: string; value: string; options: readonly PickOption[]; attrs?: string }): string {
  const shown = o.options.find(([v]) => v === o.value)?.[1] ?? o.value;
  return `<button type="button" class="pk" data-pick="${esc(JSON.stringify(o.options))}" data-in="${esc(o.key)}" value="${esc(o.value)}" data-label="${esc(o.label)}" aria-label="${esc(`${o.label}: ${shown}`)}" aria-haspopup="listbox" aria-expanded="false" ${o.attrs ?? ""}><span>${esc(shown)}</span></button>`;
}

/** Opens the list for every pickHtml button inside `root`, until `signal` ends. Call once per surface. */
export function wirePick(root: HTMLElement, signal: AbortSignal): void {
  const doc = root.ownerDocument;
  let open: { layer: HTMLElement; key: string; off: AbortController } | null = null;
  const button = (key: string): HTMLButtonElement | undefined =>
    Array.from(root.querySelectorAll<HTMLButtonElement>("[data-pick]")).find((b) => b.dataset["in"] === key);

  const close = (refocus: boolean): void => {
    if (!open) return;
    const { layer, key, off } = open;
    open = null;
    off.abort();
    layer.remove();
    const b = button(key);
    b?.setAttribute("aria-expanded", "false");
    if (refocus) b?.focus({ preventScroll: true });
  };

  const choose = (key: string, value: string, label: string): void => {
    close(true);
    const b = button(key);
    if (!b || b.value === value) return;
    b.value = value;
    b.setAttribute("aria-label", `${b.dataset["label"] ?? ""}: ${label}`);
    const text = b.querySelector("span");
    if (text) text.textContent = label;
    b.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const show = (b: HTMLButtonElement): void => {
    const key = b.dataset["in"] ?? "";
    const again = open?.key === key;
    close(false);
    if (again) return;
    const options = JSON.parse(b.dataset["pick"] ?? "[]") as PickOption[];
    const off = new AbortController();
    // on the body, so no surface redraw or scroll box takes it; the wrapper brings the theme's colours
    const layer = doc.createElement("div");
    layer.className = "v2 pk-layer";
    layer.dataset["theme"] = root.closest<HTMLElement>("[data-theme]")?.dataset["theme"] ?? "";
    const pop = layer.appendChild(doc.createElement("div"));
    pop.className = "pk-pop";
    pop.setAttribute("role", "listbox");
    pop.setAttribute("aria-label", b.dataset["label"] ?? "");
    pop.innerHTML = options // standard-ok: every value goes through esc(), TICK is our own
      .map(([v, t], i) => `<button type="button" role="option" aria-selected="${v === b.value}" data-i="${i}"><span>${esc(t)}</span>${v === b.value ? TICK : ""}</button>`)
      .join("");
    doc.body.append(layer);
    open = { layer, key, off };
    b.setAttribute("aria-expanded", "true");

    const win = doc.defaultView!;
    const at = b.getBoundingClientRect();
    const width = Math.min(Math.max(at.width, 200), win.innerWidth - 16);
    pop.style.width = `${width}px`;
    pop.style.left = `${Math.max(8, Math.min(at.left, win.innerWidth - width - 8))}px`;
    const below = win.innerHeight - at.bottom - 12;
    const up = below < Math.min(pop.scrollHeight, 220) && at.top - 12 > below;
    pop.style.maxHeight = `${Math.min(320, up ? at.top - 12 : below)}px`;
    if (up) pop.style.bottom = `${win.innerHeight - at.top + 4}px`;
    else pop.style.top = `${at.bottom + 4}px`;

    const rows = Array.from(pop.querySelectorAll<HTMLButtonElement>("button"));
    (rows[options.findIndex(([v]) => v === b.value)] ?? rows[0])?.focus({ preventScroll: true });

    pop.addEventListener(
      "click",
      (e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
        const picked = row && options[Number(row.dataset["i"])];
        if (picked) choose(key, picked[0], picked[1]);
      },
      { signal: off.signal },
    );
    pop.addEventListener(
      "keydown",
      (e) => {
        const i = rows.indexOf(doc.activeElement as HTMLButtonElement);
        const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : null;
        if (to !== null) rows[(to + rows.length) % rows.length]?.focus();
        else if (e.key === "Escape" || e.key === "Tab") close(true);
        else return; // Enter and Space press the focused row by themselves
        e.preventDefault();
        e.stopPropagation();
      },
      { signal: off.signal },
    );
    doc.addEventListener("pointerdown", (e) => {
      const t = e.target as Node;
      if (!pop.contains(t) && !button(key)?.contains(t)) close(false);
    }, { signal: off.signal, capture: true });
    // the list is placed once, so anything that moves the page under it closes it
    win.addEventListener("resize", () => close(false), { signal: off.signal });
    doc.addEventListener("scroll", (e) => { if (e.target !== pop) close(false); }, { signal: off.signal, capture: true });
  };

  root.addEventListener(
    "click",
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-pick]");
      if (b) show(b);
    },
    { signal },
  );
  root.addEventListener(
    "keydown",
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-pick]");
      if (!b || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
      e.preventDefault();
      show(b);
    },
    { signal },
  );
  signal.addEventListener("abort", () => close(false));
}
