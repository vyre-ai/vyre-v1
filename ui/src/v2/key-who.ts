// Who a pasted AI key is for: "Everyone in the company" or "Only me". Asked on every screen that saves a key, by the same words as the first-run card, and nothing is chosen for the person.
import { esc } from "./esc.ts";
import type { SurfaceData } from "./surface.ts";

export type KeyWho = "everyone" | "me";

/** What may be asked: `ask` when this person may give a key to the whole company, `unknown` when that could not be checked (no key is saved then, so it never becomes only theirs without asking). */
export interface MayShare { ask: boolean; unknown: boolean; spaceKeyId: string }
export const NOT_SHARED: MayShare = { ask: false, unknown: false, spaceKeyId: "" };

/** A company only, and only for someone who may set its key. `read` names the surface's query of providers.space_key.get. */
export async function mayShareKey(data: Pick<SurfaceData, "get">, read: string): Promise<MayShare> {
  const space = (await data.get("session.space").catch(() => null)) as { kind?: unknown } | null;
  if (space?.kind !== "team") return NOT_SHARED;
  try {
    const r = (await data.get(read)) as { mayShare?: unknown; spaceKeyId?: unknown } | null;
    return { ask: r?.mayShare === true, unknown: false, spaceKeyId: typeof r?.spaceKeyId === "string" ? r.spaceKeyId : "" };
  } catch (e) {
    return (e as { name?: string } | null)?.name === "NotAvailableError" ? NOT_SHARED : { ask: false, unknown: true, spaceKeyId: "" };
  }
}

/** The two choices under a key field. `press` is the attribute the surface's click table reads; the pressed one carries its choice in `data-v`. */
export function keyWhoHtml(may: MayShare, who: KeyWho | null, action: string, press: "data-a" = "data-a"): string {
  if (may.unknown) return `<p class="v-who-note" role="alert">Could not check who this key can be for. Open this again to retry.</p>`;
  if (!may.ask) return "";
  const one = (v: KeyWho, label: string): string => `<button type="button" role="radio" aria-checked="${who === v}" class="v-who-b${who === v ? " on" : ""}" ${press}="${esc(action)}" data-v="${v}">${label}</button>`;
  return `<div class="v-who"><div class="v-who-pick" role="radiogroup" aria-label="Who is this key for">${one("everyone", "Everyone in the company")}${one("me", "Only me")}</div><p class="v-who-note">Everyone's use is billed to this key. A plan you signed in to stays yours.</p></div>`;
}

/** True while the person still has to answer, or the answer could not be read. */
export const whoUnsaid = (may: MayShare, who: KeyWho | null): boolean => may.unknown || (may.ask && who === null);

/** "Everyone in the company can use this key", on a key already saved. */
export function keyShareHtml(on: boolean, action: string, id: string, fixed: boolean): string {
  if (fixed) return `<p class="v-who-note">Everyone in the company can use this key.</p>`;
  return `<div class="v-who-row"><span>Everyone in the company can use this key</span><button type="button" class="v-who-sw${on ? " on" : ""}" role="switch" aria-checked="${on}" aria-label="Everyone in the company can use this key" data-a="${esc(action)}" data-id="${esc(id)}"><i></i></button></div>`;
}
