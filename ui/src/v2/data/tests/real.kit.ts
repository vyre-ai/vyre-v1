// What the checks of a company's own table share: a table with two rows, a page that opens it, and what was sent. No checks in here.
import path from "node:path";
import { openSurface, type Harness } from "../../library/test-compat.ts";
import { maps } from "../live.ts";
import type { Row, TableDef } from "../queries.ts";

// the map a source shows its answer with; a source without one is a broken test, said at once
function mapped(
  source: string,
  data: unknown,
  input: Parameters<NonNullable<NonNullable<typeof maps.get>[string]["out"]>>[1],
): unknown {
  const out = maps.get?.[source]?.out;
  if (!out) throw new Error(`no map for ${source}`);
  return out(data as Parameters<typeof out>[0], input);
}

export const f = (key: string, type: string, title: string) => ({ key, type, title });
export const FIELDS = [
  f("company", "text", "Company"),
  f("plan", "select", "Plan"),
  f("seats", "number", "Seats"),
  f("rating", "number", "Rating"),
  f("amount", "number", "Amount"),
  f("owner", "select", "Owner"),
  f("renew", "date", "Renews"),
  {
    ...f("status", "status", "Status"),
    options: {
      stages: [
        { key: "lead", title: "New lead" },
        { key: "active", title: "Active customer" },
        { key: "gone", title: "Left us" },
      ],
    },
  },
  f("added_remark", "text", "Remark"),
  {
    ...f("added_tags", "multichoice", "Tags"),
    options: {
      choices: [
        { key: "t1", title: "Press" },
        { key: "t2", title: "Partner" },
      ],
    },
  },
  f("added_paid", "checkbox", "Paid up"),
];
export const RECORDS = [
  {
    id: "rec_1",
    fields: {
      company: "Real Co",
      plan: "gold",
      seats: 4,
      rating: 3,
      amount: 10,
      owner: "north",
      renew: "2028-05-20",
      status: "active",
      added_tags: ["t1", "t2"],
      added_paid: false,
    },
  },
  {
    id: "rec_2",
    fields: {
      company: "Other Co",
      plan: "silver",
      seats: 6,
      rating: 2,
      amount: 20,
      owner: "south",
      renew: "2028-06-20",
      status: "lead",
    },
  },
];

/** The page as a company sees it on 1 May 2028: no sample behind it, every write is kept for the test to read. */
export async function openReal(
  fields: object[],
  records: object[],
  {
    theme = "light",
    timezone,
    answers = {},
    ...o
  }: { syncedFrom?: string; theme?: "light" | "dark"; timezone?: string; answers?: Record<string, unknown> } = {},
): Promise<Harness> {
  const input = { id: "customers" };
  const type = { key: "customers", title: "Customer", plural: "Customers", titleField: "company", fields, ...o };
  const def = mapped("data.table.def", { types: [type] }, input) as TableDef;
  const page = mapped("data.table.rows", { rows: records }, input) as { rows: Row[]; total: number };
  const h = await openSurface(path.dirname(import.meta.dirname), {
    view: "tables",
    data: "nomaps",
    theme,
    now: "2028-05-01T09:00:00Z",
  });
  await h.ready();
  if (timezone)
    await (
      await h.page.context().newCDPSession(h.page)
    ).send("Emulation.setTimezoneOverride", { timezoneId: timezone });
  await h.page.evaluate(`(() => {
    const p = window.__v2.provider, answers = ${JSON.stringify({ "data.table.def": def, "data.table.rows": page, ...answers })};
    window.__sent = [];
    p.get = (q) => Promise.resolve(answers[q] ?? null);
    p.act = (a, i) => { window.__sent.push({ a, i }); return Promise.resolve({ ok: true }); };
  })()`);
  await h.page.evaluate(`window.__v2.surface.update({ view: "table", id: "customers" })`);
  await h.page.locator(".tb-tr[data-id]").first().waitFor();
  return h;
}
export const live = (o: { syncedFrom?: string; theme?: "light" | "dark" } = {}): Promise<Harness> =>
  openReal(FIELDS, RECORDS, o);
export const box = (h: Harness, key: string) =>
  h.page
    .locator(".tb-tr[data-id]", { hasText: "Real Co" })
    .locator(`.tb-c[data-c="${FIELDS.findIndex((x) => x.key === key)}"]`);
export const type = async (h: Harness, key: string, text: string): Promise<void> => {
  await box(h, key).click();
  await box(h, key).click();
  await h.page.waitForSelector("input.tb-ed");
  await h.page.keyboard.press("Control+a");
  await h.page.keyboard.type(text);
  await h.page.keyboard.press("Enter");
};
export const sent = (h: Harness) =>
  h.page.evaluate("window.__sent") as Promise<
    Array<{ a: string; i: { cells?: Array<{ key: string; value: unknown }> } }>
  >;
export const lastValue = async (h: Harness): Promise<unknown> => (await sent(h)).at(-1)?.i.cells?.[0]?.value;
