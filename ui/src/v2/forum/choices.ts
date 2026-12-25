// A question on a post: its choices to press, and what a press does before Vyre has answered.
import { esc } from "../esc.ts";
import type { Actions, Post } from "./queries.ts";

export interface Picking {
  /** by post: the choice just pressed, or -1 for one just taken back */
  picking?: Map<string, number> | undefined;
}

export function choicesHtml(v: Picking, p: Post): string {
  if (!p.choices) return "";
  const pressed = v.picking?.get(p.postId);
  const rows = p.choices.map((c, i) => {
    const mine = pressed === undefined ? c.mine : pressed === i;
    const count = c.count - (c.mine ? 1 : 0) + (mine ? 1 : 0);
    return `<button data-a="pick" data-k="${esc(p.postId)}:${i}" data-on="${mine ? "" : "1"}" aria-pressed="${mine}"><span>${esc(c.text)}</span>${count ? `<span>${count}</span>` : ""}</button>`;
  });
  return `<div class="f-ch" role="group" aria-label="Choices">${rows.join("")}</div>`;
}

export interface PickHost {
  send(input: { postId: string; choice: number; on: boolean }): Promise<unknown>;
  draw(): void;
  show(): Promise<void>;
  failed(e: unknown): void;
}

/** The press shows at once, and goes back if Vyre says no. */
export async function pick(v: Picking, host: PickHost, key: string, on: boolean): Promise<void> {
  const [postId = "", n] = key.split(":");
  const choice = Number(n);
  const want = on ? choice : -1;
  (v.picking ??= new Map()).set(postId, want);
  host.draw();
  try {
    await host.send({ postId, choice, on });
    await host.show();
  } catch (e) {
    host.failed(e);
  }
  // a later press on the same question has its own answer coming
  if (v.picking.get(postId) === want) v.picking.delete(postId);
  host.draw();
}

export interface LikeHost {
  send(input: Actions["forum.react"]["in"]): Promise<unknown>;
  draw(): void;
  beat(postId: string, on: boolean): void;
  show(): Promise<void>;
  failed(e: unknown): void;
}

/** The heart answers the press, and goes back if Vyre says no. */
export async function like(liking: Map<string, boolean>, host: LikeHost, postId: string, on: boolean): Promise<void> {
  liking.set(postId, on);
  host.draw();
  host.beat(postId, on);
  try {
    await host.send({ postId, reaction: "agree", on });
    await host.show();
  } catch (e) {
    host.failed(e);
  }
  // a later press on the same heart has its own answer coming
  if (liking.get(postId) === on) liking.delete(postId);
  host.draw();
}
