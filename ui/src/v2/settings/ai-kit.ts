// What the AI choice sections share: one read that may answer nothing, the server's own words for a refusal, and the few pieces of page they draw.
import { esc } from "../esc.ts";
import type { SurfaceData } from "../surface.ts";

export type Data = Pick<SurfaceData, "get" | "act">;

export interface Section {
  load(): Promise<void>;
  html(): string;
  /** True when the press was one of this section's. */
  press(action: string, value: string): boolean;
}

export const NOT_SAVED = "The change did not save. Try again.";

/** A part that cannot be read is left out, never guessed. */
export async function read<T>(data: Data, name: string, input?: unknown): Promise<T | null> {
  try {
    return ((await data.get(name, input)) ?? null) as T | null;
  } catch {
    return null;
  }
}

export const why = (e: unknown): string => (e as { sentence?: string } | null)?.sentence || NOT_SAVED;

export interface Model { provider: string; model: string; title: string; driver: string; allowed: boolean }
export interface Provider { driver: string; title: string }
export interface Account {
  ref: string;
  driver: string;
  provider?: string;
  title: string;
  name?: string;
  mine: boolean;
  spaceKey?: boolean;
  providerId?: string;
  keepsNothing?: boolean;
  aliases?: string[];
}

const CHEV = '<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 4.5L10 8l-3.5 3.5"/></svg>';
const attrs = (action: string, value: string): string => `data-a="${esc(action)}" data-v="${esc(value)}"`;

export const group = (label: string): string => `<div class="sy-glab"><span>${esc(label)}</span></div>`;
export const list = (inner: string): string => `<div class="sy-list sy-add">${inner}</div>`;
export const note = (text: string): string => (text ? `<p class="v-who-note" role="status">${esc(text)}</p>` : "");

/** A row that opens the choices under it. */
export const openRow = (value: string, title: string, sub: string, open: boolean): string =>
  `<button type="button" class="sy-addrow" aria-expanded="${open}" ${attrs("ac-open", value)}><span class="sy-t"><b>${esc(title)}</b><span>${esc(sub)}</span></span><span class="sy-chev">${CHEV}</span></button>`;

export const pane = (inner: string): string => `<div class="sy-key">${inner}</div>`;

export const choice = (action: string, value: string, label: string, on: boolean): string =>
  `<button type="button" class="v-who-b${on ? " on" : ""}" aria-pressed="${on}" ${attrs(action, value)}>${esc(label)}</button>`;

export const button = (action: string, value: string, label: string, kind = "pri"): string =>
  `<button type="button" class="sy-quiet ${kind}" ${attrs(action, value)}>${esc(label)}</button>`;

export const flip = (action: string, value: string, label: string, on: boolean, off = false): string =>
  `<div class="v-who-row"><span>${esc(label)}</span><button type="button" class="v-who-sw${on ? " on" : ""}" role="switch" aria-checked="${on}" ${attrs(action, value)} aria-label="${esc(label)}"${off ? ' disabled style="opacity:.4"' : ""}><i></i></button></div>`;
