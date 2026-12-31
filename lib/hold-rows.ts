// The rows the server writes for a held step, in the names people see. Both chat cards and Needs you read them here. On any other step rows are not the server's own and are passed over,
// so nobody can dress up a card with them. Safe for the browser: no imports.
export interface CardRow {
  label: string;
  text: string;
}

const ROW_CAPS: ReadonlySet<string> = new Set(["schema.apply", "projects.create", "projects.teammates.create", "tasks.create", "agents.update", "threads.delete", "threads.leave"]);
const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");

export function cardRows(cap: unknown, rows: unknown): CardRow[] {
  if (typeof cap !== "string" || !ROW_CAPS.has(cap) || !Array.isArray(rows)) return [];
  return rows
    .map((r: unknown) => (r !== null && typeof r === "object" ? (r as Record<string, unknown>) : {}))
    .map((r) => ({ label: text(r["label"]), text: text(r["text"]) }))
    .filter((r) => r.text !== "");
}
