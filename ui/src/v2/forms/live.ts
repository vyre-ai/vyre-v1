// The Forms window on the real product: forms.* for the forms, schema.types.* for what they write into.
import type { CapMap } from "../../../../generated/types.ts";
import { listedTable } from "../data/live.ts";
import type { LiveMaps } from "../provider/types.ts";

const str = (i: unknown, k: string): string => String((i as Record<string, unknown> | null)?.[k] ?? "");
/** A write goes out with what the window put in, and its answer (done, or waiting for a yes) comes back as it is. */
const asGiven = (i: unknown): unknown => i;

export const maps: LiveMaps = {
  get: {
    "forms.list": { cap: "forms.list", input: () => ({ limit: 500 }) },
    "forms.get": { cap: "forms.get", input: (i) => ({ formId: str(i, "formId") }) },
    "forms.types": {
      cap: "schema.types.list",
      input: () => ({ section: "space" }),
      out: (raw) => (raw as CapMap["schema.types.list"]["out"]).types.filter(listedTable).map((t) => ({ id: t.key, name: t.title })),
    },
    "forms.fields": {
      cap: "schema.types.get",
      input: (i) => ({ type: str(i, "type") }),
      out: (raw) => (raw as CapMap["schema.types.get"]["out"]).type.fields.map((f) => ({ key: f.key, title: f.title, type: f.type, required: f.required === true })),
    },
    "forms.answers": { cap: "forms.submissions", input: asGiven },
    "forms.bookings": { cap: "bookings.list", input: asGiven },
    "forms.titlekey": {
      cap: "schema.types.get",
      input: (i) => ({ type: str(i, "type") }),
      out: (raw) => (raw as CapMap["schema.types.get"]["out"]).type.titleField ?? "name",
    },
    "forms.records": { cap: "records.get_many", input: asGiven, out: (raw) => (raw as CapMap["records.get_many"]["out"]).rows },
  },
  act: {
    "forms.create": { cap: "forms.create", input: asGiven },
    "forms.booking_create": { cap: "bookings.page_create", input: asGiven },
    "forms.design_set": { cap: "forms.design_set", input: asGiven },
    "forms.update": { cap: "forms.update", input: asGiven },
    "forms.fields_set": { cap: "forms.fields_set", input: asGiven },
    "forms.publish": { cap: "forms.publish", input: asGiven },
    "forms.unpublish": { cap: "forms.unpublish", input: asGiven },
    "forms.delete": { cap: "forms.delete", input: asGiven },
  },
};
