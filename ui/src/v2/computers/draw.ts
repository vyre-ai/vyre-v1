// The computers, drawn flat. Ported from the approved drawing.
import type { Machine } from "./queries.ts";

type Kind = "mac" | "winl" | "server";

export const kindOf = (m: Machine): Kind => (m.kind !== "computer" ? "server" : /darwin|mac/i.test(m.os ?? "") ? "mac" : "winl");

export function drawing(kind: Kind): string {
  if (kind === "server") {
    const bays = [110, 134, 158].map((y) => `<rect class="bay" x="30" y="${y}" width="260" height="10" rx="5"/>`).join("");
    return `<svg viewBox="0 90 320 106" aria-hidden="true"><rect class="shell" x="8" y="94" width="304" height="98" rx="14"/>${bays}</svg>`;
  }
  const shape =
    kind === "mac"
      ? `<rect class="shell" x="34" y="2" width="252" height="174" rx="13"/><rect class="glass" x="41" y="9" width="238" height="158" rx="7"/><path class="shell" d="M5 177h310v3a11 11 0 0 1-11 11H16a11 11 0 0 1-11-11z"/><path class="edge" d="M134 177v1a5 5 0 0 0 5 5h42a5 5 0 0 0 5-5v-1"/>`
      : `<rect class="shell" x="34" y="4" width="252" height="170" rx="6"/><rect class="glass" x="42" y="12" width="236" height="154" rx="2"/><path class="shell" d="M14 176h292l8 11a3 3 0 0 1-3 5H9a3 3 0 0 1-3-5z"/><path class="edge" d="M136 182h48"/>`;
  return `<svg viewBox="0 0 320 196" aria-hidden="true">${shape}</svg>`;
}
