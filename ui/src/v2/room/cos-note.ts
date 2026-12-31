// Under the line the Chief of Staff said by itself: why it said it, where it read it, and the person's mark. One place for the computer and the phone.
import { esc } from "../esc.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

export interface CosNote { ideaId: string; why: string; url?: string }
/** The same four marks as under the ideas on Home (shell/ideas.ts). */
const MARKS: readonly (readonly [string, string])[] = [["useful", "Useful"], ["knew", "Knew it"], ["wrong", "Wrong"], ["no", "Don't care"]];

/** The note a `cos_note` block carries, or nothing for any other block. */
export function cosNoteOf(b: { type: string; data?: unknown }): CosNote | null {
  const d = (b.data ?? {}) as { ideaId?: unknown; why?: unknown; url?: unknown };
  if (b.type !== "cos_note" || typeof d.ideaId !== "string" || typeof d.why !== "string") return null;
  return { ideaId: d.ideaId, why: d.why, ...(typeof d.url === "string" && /^https?:\/\//.test(d.url) ? { url: d.url } : {}) };
}

export const whyKey = (n: CosNote): string => "why:" + n.ideaId;
export const markKey = (ideaId: string, mark: string): string => "mark:" + ideaId + ":" + mark;
/** One mark at a time. */
export function markChosen(open: Record<string, boolean>, ideaId: string, mark: string): void {
  for (const [k] of MARKS) open[markKey(ideaId, k)] = k === mark;
}

export function cosView(n: CosNote, open: Record<string, boolean>): VNode {
  const shown = !!open[whyKey(n)];
  return h(
    "div",
    { cls: "cos-foot" },
    h("div", { cls: "cos-row" },
      h("button", { cls: "undo", act: "note", data: { id: whyKey(n) }, attrs: { type: "button", "aria-expanded": String(shown) } }, "Why this?"),
      n.url ? h("a", { cls: "undo", attrs: { href: n.url, target: "_blank", rel: "noopener noreferrer" } }, "Where from") : null,
      h("span", { cls: "cos-marks", attrs: { role: "group", "aria-label": "Your mark" } },
        MARKS.map(([k, label]) => h("button", { cls: "undo", act: "cos-mark", data: { idea: n.ideaId, mark: k }, attrs: { type: "button", "aria-pressed": String(!!open[markKey(n.ideaId, k)]) } }, label)))),
    shown ? h("p", { cls: "cos-why" }, n.why) : null,
  );
}

export function cosHtml(n: CosNote, open: Record<string, boolean>): string {
  const shown = !!open[whyKey(n)];
  const marks = MARKS.map(([k, label]) => `<button class="cos-b" data-a="cos-mark" data-idea="${esc(n.ideaId)}" data-mark="${k}" aria-pressed="${!!open[markKey(n.ideaId, k)]}">${esc(label)}</button>`).join("");
  return `<div class="cos-foot"><div class="cos-row"><button class="cos-b" data-a="more" data-key="${esc(whyKey(n))}" aria-expanded="${shown}">Why this?</button>${n.url ? `<a class="cos-b" href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">Where from</a>` : ""}<span class="cos-marks" role="group" aria-label="Your mark">${marks}</span></div>${shown ? `<p class="cos-why">${esc(n.why)}</p>` : ""}</div>`;
}
