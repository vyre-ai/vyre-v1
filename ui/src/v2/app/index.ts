// The App surface: the gallery of apps agents built, the proposal for a new one, and one deployed site or app as its own page.
// Ported from prototypes/next-app (VyreApp). mount draws what model.ts says and turns presses into calls on it. No state outside the closure (surface rule 3).
import type { Surface, SurfaceCtx } from "../surface.ts";
import { mountTable } from "../table/index.ts";
import type { TableHandle } from "../table/index.ts";
import { createModel } from "./model.ts";

export type { Queries } from "./queries.ts";

export function mount(el: HTMLElement, ctx: SurfaceCtx): Surface {
  const ac = new AbortController();
  const sig = { signal: ac.signal };
  let dead = false;
  let live = ctx;
  el.textContent = "";
  const root = document.createElement("div");
  root.className = "v2 v2-app";
  root.dataset["theme"] = ctx.theme === "dark" ? "dark" : "light";
  el.appendChild(root);

  const model = createModel(
    { data: ctx.data, now: () => ctx.now(), onAction: (a) => live.onAction(a), onOpen: (t) => live.onOpen(t), changed: () => { if (!dead) render(); } },
    { view: ctx.view, id: ctx.id ?? "", start: ctx.start },
  );

  // the shared table lives across drawings: its box is lifted out before the page is redrawn and put back, then given the new rows
  let table: { el: HTMLElement; handle: TableHandle } | null = null;
  function drawTable(kept: HTMLElement | null): void {
    const slot = root.querySelector<HTMLElement>("[data-table-host]");
    if (!slot) { if (table) { table.handle.unmount(); table = null; } return; }
    const opts = model.tableOptions();
    if (kept && table) { slot.replaceWith(kept); table.handle.update(opts); return; }
    if (table) table.handle.unmount();
    table = { el: slot, handle: mountTable(slot, opts) };
  }
  function render(): void {
    const keep = new Map<string, [number, number]>();
    root.querySelectorAll<HTMLElement>("[data-sc]").forEach((n) => keep.set(n.dataset["sc"] ?? "", [n.scrollLeft, n.scrollTop]));
    const typing = document.activeElement && root.contains(document.activeElement) && (document.activeElement as HTMLElement).matches("input");
    if (typing && !(document.activeElement as HTMLElement).hasAttribute("data-vedit") && !(document.activeElement as HTMLElement).hasAttribute("data-draft") && !(document.activeElement as HTMLElement).hasAttribute("data-why")) return; // a word being typed is never redrawn from under the person
    const kept = table && table.el.isConnected ? table.el : null;
    if (kept) kept.remove();
    root.innerHTML = model.html(); // standard-ok: model.html wraps every value from data in esc(), tested in the hostile-input tests
    drawTable(kept);
    root.querySelectorAll<HTMLElement>("[data-sc]").forEach((n) => { const p = keep.get(n.dataset["sc"] ?? ""); if (p) { n.scrollLeft = p[0]; n.scrollTop = p[1]; } });
    const ve = root.querySelector<HTMLInputElement>("[data-vedit]"); if (ve) { ve.focus(); ve.select(); }
    const f = (globalThis as { VyFaces?: { scan?: (r: HTMLElement) => void } }).VyFaces;
    if (f && f.scan) f.scan(root);
  }

  root.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("[data-act]") as HTMLElement | null;
    if (!b || !root.contains(b)) return;
    if ((b.dataset["act"] === "gscrim" || b.dataset["act"] === "cdscrim") && e.target !== b) return; // only a press on the dimmed page itself closes the card
    void model.press(b.dataset["act"] ?? "", { ...b.dataset } as Record<string, string>);
  }, sig);
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") root.querySelector<HTMLElement>('.cd [aria-label="Close"]')?.click();
    const t = e.target as HTMLInputElement;
    if ((e.key === "Enter" || e.key === " ") && t.getAttribute && t.getAttribute("role") === "button" && t.dataset["act"]) { e.preventDefault(); void model.press(t.dataset["act"] ?? "", { ...t.dataset } as Record<string, string>); return; }
    if (e.key === "Enter" && t.matches && t.matches("[data-logq]")) { e.preventDefault(); void model.press("xlogq", {}); }
    else if (e.key === "Enter" && t.matches && t.matches("[data-vedit]")) { e.preventDefault(); void model.press("xvsave", {}); }
    else if (e.key === "Escape" && t.matches && t.matches("[data-vedit]")) { model.state.vedit = null; render(); }
  }, sig);
  root.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.matches("[data-logq]")) model.type("logq", t.value);
    else if (t.matches("[data-vedit]")) model.type("var", t.value);
    else if (t.matches("[data-draft]")) model.type("draft", t.value, t.dataset["id"]);
    else if (t.matches("[data-why]")) model.type("why", t.value);
  }, sig);

  render();
  void model.ready.then(() => { if (!dead) render(); });

  return {
    update(next) {
      live = { ...live, ...next };
      if (next.theme) root.dataset["theme"] = next.theme === "dark" ? "dark" : "light";
      if (next.view !== undefined || next.id !== undefined) model.setView(next.view ?? live.view, next.id);
    },
    say: (text) => model.say(text),
    hint: () => model.hint(),
    unmount() { dead = true; ac.abort(); table?.handle.unmount(); model.destroy(); el.textContent = ""; },
  };
}
