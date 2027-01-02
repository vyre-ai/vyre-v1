// What the three sections of Check access share: one open chooser at a time, and one action at a time.
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import type { Part } from "./own-parts.ts";

export interface Option { id: string; name: string }

export function makeShared(c: Part) {
  const { act, redraw, L, pw, btn, inp } = c;
  const s = { open: "", typed: "", term: "", note: "", busy: false };

  /** Opens a chooser, or shuts the one that is open. */
  function toggle(slot: string): void {
    Object.assign(s, { open: s.open === slot ? "" : slot, typed: "", term: "" });
    redraw();
  }

  /** "Label: chosen. Choose", and under it, when open, a search and the matches. */
  function chooser(slot: string, label: string, options: readonly Option[] | null, chosen: string, none: string): string {
    const now = options?.find((o) => o.id === chosen);
    let h = L(`${E(label)}: ${now ? E(now.name) : E(none)}. ${pw(s.open === slot ? "Done" : "Choose", "chk-open", `data-id="${E(slot)}" aria-expanded="${s.open === slot}"`, "q")}`);
    if (s.open !== slot) return h;
    if (!options) return h + L("That list could not be read.", "g");
    const term = s.term.trim().toLowerCase();
    const found = options.filter((o) => o.name.toLowerCase().includes(term));
    h += L(`${inp("chk-q", "Search", s.typed)} ${btn("Find", "chk-find")}`);
    if (!found.length) return h + L("Nothing matches.", "g");
    h += L(found.slice(0, 12).map((o) => pw(E(o.name), "chk-pick", `data-id="${E(`${slot}:${o.id}`)}"`)).join(", "));
    if (found.length > 12) h += L("Search to see more.", "g");
    return h;
  }

  /** One of a few words. */
  const choices = (action: string, options: readonly (readonly [string, string])[], on: string): string =>
    options.map(([id, name]) => pw(E(name), action, `data-id="${E(id)}" aria-pressed="${on === id}"`, on === id ? "on" : "q")).join(", ");

  /** Does one thing, says when it waits or did not happen, then reads again. */
  async function run(failed: string, name: string, input: Record<string, unknown>, after: () => Promise<void>): Promise<void> {
    if (s.busy) return;
    s.busy = true; s.note = ""; redraw();
    try { s.note = held(await act(name, input)) ?? ""; } catch (e) { s.note = `${failed} ${e instanceof Error ? e.message : ""}`.trim(); }
    s.busy = false;
    await after();
    redraw();
  }

  return { s, toggle, chooser, choices, run };
}
export type Shared = ReturnType<typeof makeShared>;
