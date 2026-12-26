// The computers, drawn flat, the screen filled from the bottom as far as it is busy. Ported from the approved drawing.
import type { Machine } from "./queries.ts";

type Kind = "mac" | "winl" | "server";

export const kindOf = (m: Machine): Kind => (m.kind !== "computer" ? "server" : /darwin|mac/i.test(m.os ?? "") ? "mac" : "winl");

/** `uid` keeps the clip ids apart. `busy` is 0 to 1. The fill's place is set by the caller, never written here. */
export function drawing(kind: Kind, uid: string): string {
  const fill = (x: number, y: number, w: number, h: number, r: number): string =>
    `<clipPath id="${uid}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/></clipPath><rect class="glass" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/><g clip-path="url(#${uid})"><rect class="use" x="${x}" y="${y}" width="${w}" height="${h}"/></g>`;
  if (kind === "server") {
    const bay = (cls: string): string => [110, 134, 158].map((y) => `<rect${cls} x="30" y="${y}" width="260" height="18" rx="5"/>`).join("");
    return `<svg viewBox="0 90 320 106" aria-hidden="true"><rect class="shell" x="8" y="94" width="304" height="98" rx="14"/><clipPath id="${uid}">${bay("")}</clipPath>${bay(' class="glass"')}<g clip-path="url(#${uid})"><rect class="use" x="30" y="110" width="260" height="66"/></g></svg>`;
  }
  const shape =
    kind === "mac"
      ? `<rect class="shell" x="34" y="2" width="252" height="174" rx="13"/>${fill(41, 9, 238, 158, 7)}<path class="shell" d="M5 177h310v3a11 11 0 0 1-11 11H16a11 11 0 0 1-11-11z"/><path class="edge" d="M134 177v1a5 5 0 0 0 5 5h42a5 5 0 0 0 5-5v-1"/>`
      : `<rect class="shell" x="34" y="4" width="252" height="170" rx="6"/>${fill(42, 12, 236, 154, 2)}<path class="shell" d="M14 176h292l8 11a3 3 0 0 1-3 5H9a3 3 0 0 1-3-5z"/><path class="edge" d="M136 182h48"/>`;
  return `<svg viewBox="0 0 320 196" aria-hidden="true">${shape}</svg>`;
}
