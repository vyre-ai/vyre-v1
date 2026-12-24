// The harness's one sample row, for the row page. Real screens never read this.
import { DataError } from "../provider/types.ts";
import type { SampleSet } from "../provider/types.ts";

const T = Date.UTC(2026, 11, 2, 3, 0);
const H = 3_600_000;

const OFFER = { id: "row-offer", name: "Offer.pdf" };
/** What a row's folder holds, by the row's name: the name says which case it is. */
const FILES: Record<string, { id: string; name: string }[]> = {
  northgate: [OFFER, { id: "row-seats", name: "seats.xlsx" }, { id: "row-signed", name: "Contract, signed.pdf" }],
  many: Array.from({ length: 300 }, (_, i) => ({ id: `row-many-${i}`, name: `Letter ${i + 1}.pdf` })),
  brokenfiles: [OFFER],
  hostilefiles: [{ id: "row-hostile", name: '<img src=x onerror="window.__pwn=1">.pdf' }],
};
let tries = 0;
const folderOf = (i: unknown): { id: string | null } => {
  const { recordId } = i as { recordId: string };
  if (recordId === "closedfiles") throw new DataError("This is closed to you.", "permission.no_grant");
  if (recordId === "brokenfiles" && tries++ === 0) throw new DataError("Something went wrong.", "internal.unexpected");
  return { id: FILES[recordId] ? recordId : null };
};

export const rowSample: SampleSet = {
  "data.row.record": (i: unknown) => {
    const { recordId } = i as { recordId: string };
    if (recordId === "gonerow") throw new DataError("no leads gonerow", "validation.not_found");
    if (recordId === "brokenrow") throw new DataError("Something went wrong.", "internal.unexpected");
    return { id: "northgate", fields: { name: "Northgate Dental", stage: "Replied", seats: 12, email: "hello@northgate.example", owner: "agt_mira" } };
  },
  "data.row.type": {
    key: "leads", title: "Lead", plural: "Leads", titleField: "name",
    fields: [{ key: "name", title: "Clinic" }, { key: "stage", title: "Stage" }, { key: "seats", title: "Seats" }, { key: "email", title: "Email" }],
  },
  "data.row.people": [{ id: "usr_jordan", name: "Jordan" }],
  "data.row.agents": [{ id: "agt_mira", name: "Mira" }],
  "data.row.activity": { entries: [
    { id: "a", kind: "created", at: T, actor: "agt_mira" },
    { id: "b", kind: "stage", at: T + 50 * H, actor: "agt_mira", field: "stage", to: "Replied" },
  ] },
  "data.row.source": (i: unknown) => ({ kind: (i as { field: string }).field === "email" ? "form" : "agent", actor: "agt_mira", at: T, state: "counted" }),
  "data.row.threads": { threads: [{ threadId: "c-seats", title: "Seats question", createdAt: T + 52 * H, starter: "usr_jordan" }] },
  "data.row.tasks": { tasks: [{ id: "tsk_1", title: "Send the yearly price", state: "ready" }] },
  "data.row.comments": [{ commentId: "rcm_1", text: "Asked what twelve seats cost.", by: "usr_jordan", at: T + 51 * H, replying: ["agt_mira"] }],
  "data.row.mail": { items: [] },
  "data.row.folder": folderOf,
  "data.row.files": (i: unknown) => ({ files: FILES[(i as { folder: string }).folder] ?? [], more: false }),
  "data.row.db": { columns: [{ name: "id", key: true }, { name: "city" }], rows: [["7", "Phuket"]] },
  "data.row.write": { ok: true },
};
