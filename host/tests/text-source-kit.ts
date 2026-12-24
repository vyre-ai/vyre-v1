// What the tests of text sources share: a database with the labels, a clock, and callers (host/tests/text-source.test.ts, text-source.arrivals.test.ts).
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createTextSource } from "../src/seams/text-source.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";
import { mintId } from "../../lib/ids.ts";

export const SQL = ["0003_grants.sql", "0006_text_source.sql"].map((f) =>
  fs
    .readFileSync(new URL(`../../modules/gate/migrations/${f}`, import.meta.url), "utf8")
    .replace(/ALTER TABLE[^;]*;/g, ""),
);
export const id = (prefix: string, at: number): string => mintId(prefix, at).replaceAll("-", "");
export const agent = (thread?: string) =>
  ({
    space: "spc_a",
    principal: { kind: "agent", id: "agt_a" },
    actingFor: "usr_a",
    ...(thread ? { thread } : {}),
  }) as never;
export const cap = (name: string, more: object = {}): CapabilityDef =>
  ({ name, v: 1, effects: "write", emits: ["task.updated"], ...more }) as never;
export const about = (entity: string) => ({ type: "task.updated", entity, payload: {} }) as never;
export const get = cap("tasks.get", { effects: "read", emits: [] });

/** The one guest of these worlds, and the name they chose. */
export const GUEST = { id: "usr_guest1", name: "Zebrafish order" };
export const guest = (more: object = {}) => ({ space: "spc_a", principal: { kind: "person", id: GUEST.id }, ...more }) as never;

export function world(file = ":memory:") {
  let db = new DatabaseSync(file);
  for (const s of SQL) db.exec(s);
  const space = new DatabaseSync(":memory:");
  const clock = { t: 1_000_000 };
  const state = { down: false, guest: GUEST.id };
  const open = () =>
    createTextSource({
      db: {
        all: (q, ...a) => {
          if (state.down) throw new Error("the disk is full");
          return db.prepare(q).all(...(a as never[]));
        },
        run: (q, ...a) => {
          if (state.down) throw new Error("the disk is full");
          db.prepare(q).run(...(a as never[]));
        },
      },
      records: { all: (q, ...a) => space.prepare(q).all(...(a as never[])) },
      now: () => clock.t,
      guest: (who) => (who === state.guest ? GUEST.name : undefined),
      subject: (type) => (type === "file.created" ? "/fileId" : undefined),
      threads: (t) => (t === "thr_child1" ? ["thr_child1", "thr_mail01"] : [t]),
      mark: async (threads, source) => {
        for (const t of threads)
          db.prepare(
            "INSERT INTO gate_taint (thread_id, source, at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET cleared_at = NULL",
          ).run(t, source, clock.t);
      },
    });
  const mark = (t: string, cleared: number | null = null) =>
    db
      .prepare("INSERT INTO gate_taint (thread_id, source, at, cleared_at) VALUES (?, 'mail.message.get', 1, ?)")
      .run(t, cleared);
  const marked = (t: string) =>
    db.prepare("SELECT 1 FROM gate_taint WHERE thread_id = ? AND cleared_at IS NULL").all(t).length > 0;
  const restart = () => {
    db.close();
    db = new DatabaseSync(file);
    return open();
  };
  const sql = (q: string) => db.exec(q);
  return { clock, state, mark, marked, open, restart, sql, space };
}

export const person = (more: object = {}) => ({ space: "spc_a", principal: { kind: "person", id: "usr_a" }, ...more }) as never;
export const list = (name: string) => cap(name, { effects: "read", emits: [] });
