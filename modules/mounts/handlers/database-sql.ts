// The SQL the database drive runs. A table or column name is only ever one the database itself listed, quoted; a value is only ever a parameter.
import type { PgConn } from "../../../lib/pg-client.ts";

export interface Table {
  id: string;
  schema: string;
  name: string;
}
export interface Column {
  name: string;
  type: string;
  key: boolean;
}

const quote = (name: string): string => `"${name.replaceAll("\x22", "\x22\x22")}"`;
// schema "a" with table "b.c" and schema "a.b" with table "c" are two tables: a part with a dot or a quote in it keeps its quotes in the id
const part = (name: string): string => (/[.\x22]/.test(name) ? quote(name) : name);
export const tableId = (schema: string, name: string): string => `${part(schema)}.${part(name)}`;
export const qualified = (t: Table): string => `${quote(t.schema)}.${quote(t.name)}`;

/** The tables and views a person would call theirs: the database's own catalogues are not shown. */
export async function tablesOf(db: PgConn, max: number): Promise<Table[]> {
  const r = await db.query(
    "SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema, table_name",
    [],
    max,
  );
  return r.rows.map(([schema, name]) => ({ id: tableId(String(schema), String(name)), schema: String(schema), name: String(name) }));
}

export async function columnsOf(db: PgConn, t: Table): Promise<Column[]> {
  const cols = await db.query(
    "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position",
    [t.schema, t.name],
    1000,
  );
  const keys = await db.query(
    "SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = to_regclass($1) AND i.indisprimary",
    [qualified(t)],
    100,
  );
  const key = new Set(keys.rows.map((r) => r[0]));
  return cols.rows.map(([name, type]) => ({ name: String(name), type: String(type), key: key.has(name ?? "") }));
}

/** One page of a table, in the order of its key when it has one, so that paging does not repeat or skip. */
export async function pageOf(db: PgConn, t: Table, columns: readonly Column[], offset: number, limit: number): Promise<{ rows: (string | null)[][]; more: boolean }> {
  const order = columns.filter((c) => c.key).map((c) => quote(c.name));
  const sql = `SELECT ${columns.map((c) => quote(c.name)).join(", ")} FROM ${qualified(t)}${order.length ? ` ORDER BY ${order.join(", ")}` : ""} LIMIT $1 OFFSET $2`;
  const r = await db.query(sql, [String(limit + 1), String(offset)], limit + 1);
  return { rows: r.rows.slice(0, limit), more: r.rows.length > limit };
}

/** Change one row, named by its whole key. Answers how many rows changed; the caller keeps it only when that is one. */
export async function updateRow(db: PgConn, t: Table, key: readonly [string, string][], set: readonly [string, string | null][]): Promise<number> {
  const values: (string | null)[] = [];
  const place = (v: string | null): string => `$${values.push(v)}`;
  const changes = set.map(([c, v]) => `${quote(c)} = ${place(v)}`);
  const where = key.map(([c, v]) => `${quote(c)} = ${place(v)}`);
  const r = await db.query(`UPDATE ${qualified(t)} SET ${changes.join(", ")} WHERE ${where.join(" AND ")}`, values, 0);
  return r.affected;
}
