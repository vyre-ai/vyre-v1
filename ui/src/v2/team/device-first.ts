// The team and an agent's page from what this device saved, and the page's own shape while nothing is saved. Nothing is sent or changed from here.
import { esc } from "../esc.ts";
import type { SurfaceData } from "../surface.ts";
import { bigFace } from "./face.ts";
import { loadEveryone, loadSheet } from "./model.ts";
import type { Everyone, Sheet } from "./model.ts";

/** The team as saved, and this agent's page if that was saved too. `known` is a team the Space has already answered with. */
export async function fromDevice(data: SurfaceData, id: string, known: Everyone | null): Promise<{ everyone: Everyone; sheet: Sheet | null } | null> {
  const peek = data.peek;
  // who is here is left out: a saved answer is old, and "Here" from it would be a guess
  if (!peek) return null;
  const device: SurfaceData = { ...data, get: async (q, input) => (q === "team.presence" ? null : ((await peek(q, input)) ?? null)) };
  const everyone = known ?? (await loadEveryone(device).catch(() => null)); // standard-ok: with no saved list there is nothing to draw early
  if (!everyone) return null;
  const listed = everyone.members.some((m) => m.id === id);
  const sheet = listed ? await loadSheet(device, id).catch(() => null) : null; // standard-ok: a page never saved waits for the Space
  return { everyone, sheet };
}

const bars = (...widths: number[]): string => widths.map((w) => `<span class="ghost" style="width:${w}%"></span>`).join("");

/** The page's own shape, with the name and face when the list already gave them. */
export function agentShape(name: string, look?: string): string {
  const who = name && look !== undefined ? `<span class="big">${bigFace(look, 176, "idle")}</span><span class="nmp">${esc(name)}</span>` : `<span class="big ghost"></span>${name ? `<span class="nmp">${esc(name)}</span>` : bars(60)}`;
  return `<div class="on" aria-busy="true"><aside>${who}</aside><div class="pg">${bars(40, 85, 70, 90, 55)}</div></div>`;
}
