// A made-up person for the tests of erasing: how a company meets them, and every place on disk where they are still written.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Hour } from "./member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Who {
  first: string;
  last: string;
  phone: string;
}
export const name = (w: Who): string => `${w.first} ${w.last}`;
export const mail = (w: Who): string => `${w.first.toLowerCase()}.${w.last.toLowerCase()}@outside.test`;

/** Where the person is still written: "file" for raw bytes, "file table.column" for rows a database still answers with. */
export function leftOf(h: Hour, w: Who): string[] {
  const words = [w.first, w.last, w.phone.slice(1)].map((x) => x.toLowerCase());
  const has = (v: unknown): boolean => {
    if (typeof v !== "string" && !(v instanceof Uint8Array)) return false;
    const s = (typeof v === "string" ? v : Buffer.from(v).toString("latin1")).toLowerCase();
    return words.some((x) => s.includes(x));
  };
  const out = new Set<string>();
  for (const rel of fs.readdirSync(h.dir, { recursive: true }) as string[]) {
    const file = path.join(h.dir, rel);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    if (has(fs.readFileSync(file))) out.add(rel);
    if (!rel.endsWith(".db")) continue;
    const db = new DatabaseSync(file, { readOnly: true });
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = \x27table\x27").all() as { name: string }[]) {
      let rows: Record<string, unknown>[];
      try {
        rows = db.prepare(`SELECT * FROM "${t.name}"`).all() as Record<string, unknown>[];
      } catch {
        continue; // a virtual table whose tokenizer this process does not have: its shadow tables are read as tables
      }
      for (const r of rows) for (const [k, v] of Object.entries(r)) if (has(v)) out.add(`${rel} ${t.name}.${k}`);
    }
    db.close();
  }
  return [...out].sort();
}

/** A person the way a company meets one: a record, a change, a note, a list filtered by their mail, and a device that synced them. */
export async function meet(h: Hour, w: Who): Promise<string> {
  const call = (cap: string, input: unknown): Promise<Any> => h.owner.call(cap, input as never);
  const made = await call("records.create", { type: "contact", fields: { name: name(w), email: mail(w), phone: w.phone }, idempotencyKey: `meet-${w.phone.slice(-4)}` });
  const recordId = made.record.id as string;
  await call("records.update", { type: "contact", recordId, patch: { name: `${name(w)} Jr` }, idempotencyKey: `upd-${w.phone.slice(-4)}` });
  await call("records.comments.add", { type: "contact", recordId, text: `Spoke with ${name(w)} on ${w.phone}`, idempotencyKey: `note-${w.phone.slice(-4)}` });
  await call("records.query", { type: "contact", filter: { field: "email", op: "eq", value: mail(w) } });
  await call("records.search", { type: "contact", q: w.first });
  return recordId;
}

export async function waitFor<T>(read: () => Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < 600; i++) {
    const v = await read();
    if (v !== undefined) return v;
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setTimeout(r, 100));
  }
  return assert.fail("it did not happen");
}
