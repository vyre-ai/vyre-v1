// The sample set: what the harness shows with nothing behind it. It is never used on a real Space.
import type { SampleSet } from "../provider/types.ts";
import type { Asked, Form, Question, RecordType } from "./queries.ts";

const forms: Form[] = [
  { formId: "frm_a", name: "New client intake", recordType: "client", kind: "public", state: "draft", slug: "intake", submissions: 0 },
  { formId: "frm_b", name: "How did we do", recordType: "client", kind: "survey", state: "published", slug: "feedback", submissions: 14 },
];
const fields: Record<string, Asked[]> = { frm_a: [{ field: "name", mode: "ask" }], frm_b: [{ field: "name", mode: "ask" }] };
const types: RecordType[] = [{ id: "client", name: "Client" }];
const questions: Question[] = [
  { key: "name", title: "Full name", type: "text", required: true },
  { key: "email", title: "Email", type: "email", required: false },
  { key: "about", title: "What can we help with, in as much detail as you like", type: "longtext", required: false },
];
const find = (i: unknown): Form => forms.find((f) => f.formId === (i as { formId: string }).formId)!;

export const sample: SampleSet = {
  "forms.list": () => ({ forms, total: forms.length }),
  "forms.get": (i: unknown) => ({ form: find(i), fields: fields[find(i).formId] ?? [] }),
  "forms.types": types,
  "forms.answers": (i: unknown) => {
    const n = find(i).submissions;
    return { rows: Array.from({ length: n }, (_, at) => ({ recordId: `rec_${at % 3}`, at: Date.UTC(2026, 11, 16) - at * 3_600_000, matched: false })), total: n };
  },
  "forms.bookings": { bookings: [], total: 0 },
  "forms.titlekey": "name",
  "forms.records": [{ id: "rec_0", fields: { name: "Ada Cole" } }, { id: "rec_1", fields: { name: "Priya Nair and the family trust of Coastline Dental" } }],
  "forms.fields": questions,
  "forms.create": (i: unknown) => {
    const x = i as Pick<Form, "name" | "recordType" | "kind">;
    const form: Form = { formId: `frm_${forms.length}`, name: x.name, recordType: x.recordType, kind: x.kind, state: "draft", slug: "new", submissions: 0 };
    forms.unshift(form);
    return { form };
  },
  "session.me": { id: "usr_you", name: "Jordan Lee" },
  "forms.booking_create": (i: unknown) => {
    const x = i as Pick<Form, "name" | "recordType">;
    const form: Form = { formId: `frm_${forms.length}`, name: x.name, recordType: x.recordType, kind: "booking", state: "draft", slug: "book", submissions: 0 };
    forms.unshift(form);
    return { form };
  },
  "forms.design_set": { ok: true },
  "forms.update": (i: unknown) => {
    find(i).name = (i as { name?: string }).name ?? find(i).name;
    return { ok: true };
  },
  "forms.fields_set": (i: unknown) => {
    fields[find(i).formId] = (i as { fields: Asked[] }).fields;
    return { ok: true };
  },
  "forms.publish": (i: unknown) => {
    const form = find(i);
    form.state = "published";
    const url = `https://harbor.example/f/${form.slug}`;
    return { url, embed: `<iframe src="${url}" title="Form" style="width:100%;border:0" loading="lazy"></iframe>` };
  },
  "forms.unpublish": (i: unknown) => {
    find(i).state = "closed";
    return { ok: true };
  },
};
