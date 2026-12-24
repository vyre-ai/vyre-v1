// Sample answers for the harness: the shape the kits module gives, with made-up sentences. The product never draws from this.
import type { Change, KitRow } from "./queries.ts";

export const sampleKits = (): { kits: KitRow[] } => ({
  kits: [
    { kitId: "kit_intake", installed: false, offer: { title: "Law firm intake", summary: "Takes in new enquiries and sees each new lead gets a call.", words: ["law", "legal", "llp"], first: "Add your first lead", type: "lead" } },
    { kitId: "kit_design", installed: false, offer: { title: "Design studio", summary: "Keeps commissions on a board.", words: ["design", "studio"], first: "Add your first commission", type: "commission" } },
    { kitId: "kit_base", installed: true },
  ],
});
export const sampleContents = (): { changes: Change[] } => ({
  changes: [
    { kind: "record_type", title: "Add Lead" },
    { kind: "form", title: "Add Contact us" },
    { kind: "journey", title: "Add Client intake" },
    { kind: "agent", title: "Add Intake clerk" },
    { kind: "layout", title: "Add Lead page" },
  ],
});
export const sample: Record<string, unknown> = { "kits.list": sampleKits(), "kits.contents": sampleContents(), "session.space": { name: "Harbour Law" } };
