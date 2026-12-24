// Import: read an import, list them, drop a staged one, and the CSV template of a record type (spec 2.9).
import { call, clean, ensure, findSession, dropSession, keptFrom, listSessions, me, page, raise } from "../projections.ts";
import type { ImportCtx, In, Session } from "../projections.ts";
import { IMPORTABLE } from "../mapping.ts";
import type { FieldInfo } from "../mapping.ts";
import { buildRows, compileAll, HIDDEN_ROW } from "./preview.ts";
import { fieldsOf } from "./parse.ts";

// DECISION: an import that has not been previewed has no record type yet; it shows the type `pending`.
const row = (s: Session) =>
  clean({
    importId: s.importId,
    source: s.source,
    type: s.type ?? "pending",
    state: s.state,
    runId: s.runId,
    by: s.createdBy,
    at: s.createdAt,
    created: s.created,
    updated: s.updated,
    skipped: s.skipped,
    failed: s.failed,
    ranAutomations: s.ranAutomations,
    errorsFileId: s.errorsFileId,
  });

/** One value as it will be saved. A long one is cut in the middle, and says so: the end of an address is what tells whose it is. */
const shown = (v: unknown): string => {
  const s = (typeof v === "object" ? JSON.stringify(v) : String(v)).replace(/\s+/g, " ");
  return s.length <= 80 ? s : `${s.slice(0, 38)} [cut] ${s.slice(-38)}`;
};

/** One row for the card. Columns that do not fit are named, never dropped quietly. */
const line = (rec: Record<string, unknown>): string => {
  const parts: string[] = [];
  const over: string[] = [];
  let used = 0;
  for (const [field, v] of Object.entries(rec)) {
    const part = shown(v);
    if (over.length === 0 && used + part.length <= 320) {
      parts.push(part);
      used += part.length + 2;
    } else over.push(field);
  }
  return over.length ? `${parts.join(", ")} [not shown: ${over.join(", ")}]` : parts.join(", ");
};

/** A staged, previewed import in a few facts: how many it would add, change and leave out, its file, and the first rows as they will be saved. */
async function planned(ctx: ImportCtx, s: Session) {
  const plan = s.plan;
  if (s.state !== "staged" || !plan || !s.previewToken) return undefined;
  const table = s.tables.find((t) => t.name === plan.table) ?? s.tables[0];
  if (!table) return undefined;
  const fields = new Map<string, FieldInfo>((await fieldsOf(ctx, plan.type)).map((f) => [f.key, f] as const));
  for (const n of plan.newFields) fields.set(n.key, { key: n.key, type: n.type, title: n.title });
  const rows = buildRows(table, plan.mapping, fields, compileAll(ctx, plan.mapping));
  const sample: string[] = [];
  for (let i = 0; i < rows.length && sample.length < 3; i++) {
    const rec = rows[i]?.fields;
    if (!rec || (plan.actions[i] !== "c" && plan.actions[i] !== "u")) continue;
    sample.push(line(rec));
  }
  const count = (a: string): number => plan.actions.split(a).length - 1;
  return clean({
    previewToken: s.previewToken,
    file: table.file,
    adds: count("c"),
    changes: count("u"),
    leftOut: count("e") + count("r"),
    hidden: rows.filter((b) => b.errors.some((e) => e.message === HIDDEN_ROW)).length,
    runAutomations: plan.runAutomations,
    sample,
    newFields: plan.newFields.map((f) => f.title ?? f.key),
  });
}

export async function get(ctx: ImportCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const s = findSession(ctx.db, input.importId);
  if (!s) raise(ctx, "validation.bad_input", "That import does not exist.", { importId: input.importId });
  // `planned` holds rows of the file, so it is kept from an agent as the errors below are.
  const next = !keptFrom(ctx, s) && (s.createdBy === me(ctx) || s.createdBy === ctx.principal.id) ? await planned(ctx, s) : undefined;
  return {
    import: {
      ...row(s),
      ...(next ? { planned: next } : {}),
      // a row's error can quote the row
      ...(s.errors.length && !keptFrom(ctx, s)
        ? { errors: s.errors.slice(0, 50).map((e) => clean({ row: e.row, column: e.column, message: e.message })) }
        : {}),
    },
  };
}

export async function list(ctx: ImportCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const pg = page(listSessions(ctx.db, input.type), input.cursor, input.limit);
  return clean({ imports: pg.rows.map(row), next: pg.next, total: pg.total });
}

export async function discard(ctx: ImportCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const s = findSession(ctx.db, input.importId);
  if (!s) raise(ctx, "validation.bad_input", "That import does not exist.", { importId: input.importId });
  // only what was never written can be dropped; a written import stays as the record of what happened
  if (s.state !== "staged") return { discarded: false };
  return { discarded: dropSession(ctx.db, s.importId) };
}

const EXAMPLE: Record<string, string> = {
  text: "Example",
  longtext: "A longer note",
  number: "42",
  money: "$1,200.00",
  datetime: "2026-01-31",
  duration: "90",
  checkbox: "yes",
  rating: "4",
  email: "name@example.com",
  phone: "+1 555 010 0100",
  url: "https://example.com",
  person: "usr_a1b2c3",
  multichoice: "one; two",
};
const quote = (v: string): string => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export async function template(ctx: ImportCtx, input: In): Promise<unknown> {
  const r = await call<{
    type?: { fields?: Array<{ key: string; type: string; title?: string; options?: Record<string, unknown> }> };
  }>(ctx, "schema.types.get", { type: input.type });
  const fields = (r.type?.fields ?? []).filter((f) => IMPORTABLE.has(f.type));
  const first = (f: { type: string; options?: Record<string, unknown> }): string => {
    const choices = (f.options?.["choices"] ?? f.options?.["stages"]) as
      | Array<{ key?: string; title?: string }>
      | undefined;
    if (
      (f.type === "choice" || f.type === "status" || f.type === "multichoice") &&
      Array.isArray(choices) &&
      choices.length > 0
    )
      return String(choices[0]?.title ?? choices[0]?.key ?? "");
    return EXAMPLE[f.type] ?? "Example";
  };
  return {
    text: `${fields.map((f) => quote(f.title ?? f.key)).join(",")}\n${fields.map((f) => quote(first(f))).join(",")}\n`,
  };
}
