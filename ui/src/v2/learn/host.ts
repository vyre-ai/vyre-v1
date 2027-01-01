// What the connector panels share: the Panel shape, their few bits of markup, and the address a sign-in comes back to.
// Every value from data goes through esc() and stripBidi(). A key is never written into markup: a secret field has no value attribute.
import { esc, stripBidi } from "../esc.ts";
import { signInOrigin } from "../../link-origin.ts";
import type { SurfaceCtx } from "../surface.ts";

export interface Host {
  ctx(): SurfaceCtx;
}
/** One part of the screen with its own state. A button's action starts with "x." and comes here. */
export interface Panel {
  msg: string;
  load(): Promise<void>;
  html(): string;
  press(a: string, id: string | undefined, v: string | undefined): Promise<void>;
  input(name: string, value: string): void;
}

export const get = async <T>(h: Host, name: string, input: unknown = {}): Promise<T | null> => (await h.ctx().data.get(name, input)) as T | null;
export const act = async <T>(h: Host, name: string, input: unknown): Promise<T> => (await h.ctx().data.act(name, input)) as T;

export const text = (s: string | undefined): string => esc(stripBidi(s ?? ""));
export const button = (a: string, label: string, o: { id?: string; v?: string; cls?: string; on?: boolean } = {}): string =>
  `<button class="btn${o.cls ? " " + o.cls : ""}${o.on ? " cur" : ""}" data-a="${a}"${o.id === undefined ? "" : ` data-id="${esc(o.id)}"`}${o.v === undefined ? "" : ` data-v="${esc(o.v)}"`}${o.on === undefined ? "" : ` aria-pressed="${o.on}"`}>${text(label)}</button>`;
/** A lesser way out: drawn as words, so one button on the screen stays the clear next step. */
export const plain = (a: string, label: string): string => button(a, label, { cls: "txt" });
export const acts = (...xs: string[]): string => `<div class="acts">${xs.filter(Boolean).join("")}</div>`;
export const note = (s: string): string => (s ? `<div class="find-n" role="status">${text(s)}</div>` : "");
export const heading = (s: string): string => `<div class="kh">${text(s)}</div>`;
/** A labelled field. A secret one is never filled in again: it only says that something was entered. */
export const field = (name: string, label: string, value: string, o: { secret?: boolean; hint?: string } = {}): string =>
  `<label class="fl"><span>${text(label)}</span><input data-in="${esc(name)}" type="${o.secret ? "password" : "text"}" autocomplete="off" spellcheck="false"${o.secret ? (value ? ' placeholder="Entered. Type to change it."' : "") : ` value="${esc(value)}"`}>${o.hint ? `<em>${text(o.hint)}</em>` : ""}</label>`;
export const area = (name: string, label: string, value: string): string =>
  `<label class="fl"><span>${text(label)}</span><textarea data-in="${esc(name)}" rows="5" autocomplete="off" spellcheck="false">${esc(value)}</textarea></label>`;

/** Only an https address is ever offered as a link. */
export function link(url: string, label: string): string {
  return /^https:\/\//i.test(url) ? `<p class="wh"><a class="btn pri" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text(label)}</a></p>` : "";
}

export const NO_CALLBACK = "This Space has no public address yet, so a sign-in cannot come back to it. Set one under Console, Network, then try again.";
/** Where a provider sends the person back. "" when there is nowhere. */
export function callbackUri(): string {
  const origin = signInOrigin();
  return origin ? `${origin}/oauth/callback` : "";
}
