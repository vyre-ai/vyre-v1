// Sample rows for the table's demo surface. Deterministic: no clock, no random.
import type { SampleSet } from "../provider/types.ts";
import type { TableRow } from "./types.ts";

const FIRST = ["Alder", "Birch", "Cobalt", "Delta", "Ember", "Fable", "Granite", "Harbor", "Ivory", "Juniper", "Kestrel", "Lantern", "Maple", "Nimbus", "Orchard", "Pioneer"];
const LAST = ["Labs", "Studio", "Works", "Foods", "Supply", "Partners", "Logistics", "Media", "Group", "Systems"];
const PLANS = ["Starter", "Team", "Business"];
const OWNERS = ["Priya", "Jordan", "Sam"];

export function rows(n: number): TableRow[] {
  const out: TableRow[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      id: `r${i}`,
      name: `${FIRST[i % FIRST.length] ?? ""} ${LAST[(i * 7 + Math.floor(i / FIRST.length)) % LAST.length] ?? ""} ${i + 1}`,
      plan: PLANS[(i * 5) % 3] ?? "Team",
      seats: 1 + ((i * 13) % 90),
      owner: OWNERS[(i * 7) % 3] ?? "Sam",
      spoke: `${1 + (i % 28)} Dec`,
    });
  }
  return out;
}

/** A change by someone else, pushed by a test or the harness through `table.push-external` and read by the demo's watch. */
let pushed: { id: string; key: string; value: string; by: string } | null = null;

export const sample: SampleSet = {
  "table.external": () => pushed,
  "table.push-external": (input, h) => {
    pushed = input as typeof pushed;
    h.invalidate();
    return { ok: true };
  },
  "table.demo": (input) => rows(Number((input as { n?: number } | undefined)?.n ?? 318)),
  "table.add": () => ({ ok: true }),
  "table.edit": (input) => {
    const i = input as { value?: string } | undefined;
    if (i?.value === "fail") throw new Error("That value is not allowed here.");
    return { ok: true };
  },
};
