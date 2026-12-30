// The shared part of the two purge-search live tests: a server of its own, types filled with words that can be found again in the raw bytes, and the purge run to its end.
import { after, before } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootHour } from "./member-hour.ts";
import type { Hour } from "./member-hour.ts";

export let h: Hour;
export function boot(name: string): void {
  before(async () => { h = await bootHour(name); });
  after(async () => { await h?.stop(); });
}
export const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p) : /\.db(-wal|-shm)?$/.test(e.name) ? [p] : [];
});
export const settle = async () => { for (let i = 0; i < 6; i++) { await h.d.hooks?.pump?.(); await new Promise((r) => setTimeout(r, 250)); } };
const WORDS = "river stone ledger market garden signal harbor copper window meadow".split(" ");
const filler = (i: number) => Array.from({ length: 200 }, (_, k) => WORDS[(i * 7 + k * 13 + (k >> 3)) % 10]).join(" ");

// a type with `n` records whose `note` starts with a word of its own, then enough filler to spread the index over many pages
export async function fill(type: string, what: string, n: number) {
  await h.owner.call("schema.apply", { idempotencyKey: `b-${type}`, ops: [{ op: "type.create", type, def: { title: type, plural: `${type}s`, icon: "table", titleField: "name", fields: ["name", "note"].map((key) => ({ key, type: "text", title: key })) } }] });
  for (let at = 0; at < n; at += 200) {
    await h.owner.call("records.bulk_upsert", { idempotencyKey: `f-${type}-${at}`, type, match: ["name"], createOnly: true, runAutomations: false,
      rows: Array.from({ length: Math.min(200, n - at) }, (_, k) => ({ name: `n${what}${at + k}`, note: `zq${what}gone${at + k}z ${filler(at + k)}` })) });
    await settle();
  }
}
export async function drop(key: string, ops: unknown[]) {
  const diff = (await h.owner.call("schema.diff", { ops })) as { previewToken: string; items: Array<{ itemKey: string; destructive: boolean }> };
  await h.owner.call("schema.apply", { idempotencyKey: key, ops, previewToken: diff.previewToken, confirm: diff.items.filter((i) => i.destructive).map((i) => i.itemKey) });
  await settle();
}
export const sql = (file: string, statement: string, ...args: string[]) => {
  const db = new DatabaseSync(path.join(h.dir, file));
  db.exec("PRAGMA busy_timeout = 60000");
  try { return db.prepare(statement).all(...args); } finally { db.close(); }
};
// the 30 days are over and the clean-up has run
// what a run of the clean-up answered when a step of it was broken on purpose
export const refused: unknown[] = [];
export async function expire(type: string, runs = 20) {
  sql("space.db", "UPDATE sc_trash SET expires_at = 1 WHERE type = ?", type);
  for (let t = 0; t < runs; t++) await h.d.hooks!.runPeriodic("schema.trash_purge").catch((e: unknown) => refused.push(e));
  await settle();
}
// how often a word of this shape is still in the raw bytes of the search index file (a type's own search table in space.db can keep a word in the unused part of a page: a separate fault)
export const left = (what: string) => files(h.dir).filter((f) => path.basename(f).startsWith("modules.db")).map((f) => [path.basename(f), (fs.readFileSync(f).toString("latin1").match(new RegExp(`zq${what}gone\\d+z`, "g")) ?? []).length]).filter(([, c]) => c);

