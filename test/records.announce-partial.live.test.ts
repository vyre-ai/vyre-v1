// The partial state the 1.0.0 commit could leave (issue #956): a call that made five records, whose record.created announcements were refused, but whose resource.created events were written (the commit
// appended each event on its own, and a group commit that held no refused event went through). Some records were then registered as resources and visible without ever being announced. The commit is now
// one unit (kernel/src/log/client.ts appendAll), so a refusal leaves none of the call's events; but a Space that was stopped in that state by 1.0.0 must repair exactly: here the state is made by hand,
// not by timing. After the restart: five announcements, one resource registration for each record (none twice), the doctor healthy, all six visible.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { world } from "./support/sync-live.ts";
import { boot, call, stop } from "./support/eco-live.ts";
import { cap } from "./support/bigspace-kit.ts";
import { recordEventsFinding } from "../host/src/daemon/doctor.ts";
import { LogClient } from "../kernel/src/log/index.ts";

interface Row {
  seq: number;
  type: string;
  entity: string;
  entityId: string;
  payload: Record<string, any>;
  env: Record<string, any>;
}
const rowsOf = (file: string): Row[] => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return (
      db.prepare("SELECT seq, event, payload FROM events ORDER BY seq").all() as {
        seq: number;
        event: string;
        payload: Uint8Array;
      }[]
    ).map((r) => {
      const e = JSON.parse(r.event) as { type: string; entity?: string; entity_id?: string };
      return {
        seq: r.seq,
        type: e.type,
        entity: e.entity ?? "",
        entityId: e.entity_id ?? "",
        payload: JSON.parse(new TextDecoder().decode(r.payload)),
        env: e as Record<string, any>,
      };
    });
  } finally {
    db.close();
  }
};

test(
  "a Space stopped by 1.0.0 with some records registered but not announced is repaired exactly",
  { timeout: 180_000 },
  async () => {
    const w = await world(true);
    let d = w.d;
    const dir = w.dir;
    try {
      const control = await cap(d, "records.bulk_upsert", {
        type: "contact",
        match: ["email"],
        rows: [{ name: "Control Person", email: "c@x.test" }],
        createOnly: true,
      });
      assert.equal(control.created, 1);
      // the stop: record.created is refused, and the call now leaves nothing of its events in the log (before the fix it left the resource.created events)
      const block = new DatabaseSync(d.paths.events);
      block.exec("PRAGMA busy_timeout = 5000");
      block.exec(
        "CREATE TRIGGER stop_between BEFORE INSERT ON events WHEN json_extract(NEW.event, '$.type') = 'record.created' AND json_extract(NEW.event, '$.entity') = 'record' BEGIN SELECT RAISE(ABORT, 'stopped between the two writes'); END",
      );
      const seqBefore = rowsOf(d.paths.events).at(-1)!.seq;
      const failed = await call(d, "records.bulk_upsert", {
        type: "contact",
        match: ["email"],
        rows: Array.from({ length: 5 }, (_, i) => ({ name: `Stopped Person ${i}`, email: `s${i}@x.test` })),
        createOnly: true,
        idempotencyKey: "partial1",
      });
      assert.notEqual(failed.status, 200, "the call fails at its commit");
      block.exec("DROP TRIGGER stop_between");
      block.close();
      assert.deepEqual(
        rowsOf(d.paths.events)
          .filter((r) => r.seq > seqBefore)
          .map((r) => r.type),
        [],
        "a refused announcement leaves none of the call's events in the log",
      );
      const sp = new DatabaseSync(`${dir}/space.db`, { readOnly: true });
      const stopped = (
        sp
          .prepare("SELECT id FROM rt_contact WHERE json_extract(data, '$.email') LIKE 's%@x.test' ORDER BY id")
          .all() as {
          id: string;
        }[]
      ).map((r) => r.id);
      sp.close();
      assert.equal(stopped.length, 5, "the five records are in the record store");
      // the partial state 1.0.0 could leave, made by hand: the resource registrations of two of the five reached the log
      const ctl = rowsOf(d.paths.events);
      const ctlId = ctl.find((r) => r.type === "record.created" && r.payload.fields?.email === "c@x.test")!.entityId;
      const ctlRes = ctl.find((r) => r.type === "resource.created" && JSON.stringify(r.payload).includes(ctlId))!;
      await stop(d);
      const meta = new DatabaseSync(`${dir}/events.db`, { readOnly: true });
      const spaceId = (meta.prepare("SELECT value FROM log_meta WHERE key = 'space'").get() as { value: string }).value;
      meta.close();
      const log = await LogClient.open({ path: `${dir}/events.db`, space: spaceId });
      const registered = [stopped[1]!, stopped[3]!];
      for (const id of registered) {
        const e = { ...ctlRes.env } as Record<string, any>;
        for (const k of ["seq", "id", "hash", "prev", "commit", "hlc", "at", "skew_ms"]) delete e[k];
        const clone = JSON.parse(
          JSON.stringify({ ...e, payload: ctlRes.payload })
            .split(ctlId)
            .join(id),
        );
        await log.append(clone);
      }
      await log.close();
      // the state before the restart: two registered (visible) without an announcement, three not registered
      d = await boot(dir, (async function* () {})() as never, { vault: undefined });
      await d.startupWork();
      await d.hooks?.pump?.();
      const after = rowsOf(d.paths.events);
      const made = after.filter((r) => r.type === "record.created" && stopped.includes(r.entityId));
      assert.equal(made.length, 5, "five announcements made at the start, one for each record");
      assert.deepEqual([...new Set(made.map((r) => r.entityId))].sort(), [...stopped].sort(), "each record once");
      for (const id of stopped) {
        const regs = after.filter((r) => r.type === "resource.created" && JSON.stringify(r.payload).includes(id));
        assert.equal(regs.length, 1, `${id} is registered as a resource exactly once`);
      }
      assert.equal(
        recordEventsFinding(`${dir}/space.db`, d.paths.events, Date.now() + 10 * 60_000).state,
        "healthy",
        "the doctor is clean",
      );
      const visible = await cap(d, "records.query", { type: "contact", limit: 50 });
      assert.equal(visible.rows.length, 6, "all six are visible");
    } finally {
      await stop(d);
    }
  },
);

test(
  "a call of more than one group commit (80 events) that is refused leaves none of its events, so no record is visible",
  { timeout: 180_000 },
  async () => {
    const w = await world(true);
    const d = w.d;
    try {
      const control = await cap(d, "records.bulk_upsert", {
        type: "contact",
        match: ["email"],
        rows: [{ name: "Control Person", email: "c@x.test" }],
        createOnly: true,
      });
      assert.equal(control.created, 1);
      const block = new DatabaseSync(d.paths.events);
      block.exec("PRAGMA busy_timeout = 5000");
      block.exec(
        "CREATE TRIGGER stop_between BEFORE INSERT ON events WHEN json_extract(NEW.event, \x27$.type\x27) = \x27record.created\x27 AND json_extract(NEW.event, \x27$.entity\x27) = \x27record\x27 BEGIN SELECT RAISE(ABORT, \x27stopped between the two writes\x27); END",
      );
      const seqBefore = rowsOf(d.paths.events).at(-1)!.seq;
      // 40 records are 40 record.created and 40 resource.created: more than the 64 a group commit takes, so a commit that appended them one by one split them over two transactions
      const failed = await call(d, "records.bulk_upsert", {
        type: "contact",
        match: ["email"],
        rows: Array.from({ length: 40 }, (_, i) => ({ name: `Stopped Person ${i}`, email: `s${i}@x.test` })),
        createOnly: true,
        idempotencyKey: "split1",
      });
      assert.notEqual(failed.status, 200, "the call fails at its commit");
      block.exec("DROP TRIGGER stop_between");
      block.close();
      assert.deepEqual(
        rowsOf(d.paths.events)
          .filter((r) => r.seq > seqBefore)
          .map((r) => r.type),
        [],
        "a refused announcement leaves none of the call\x27s events in the log",
      );
      const before = await cap(d, "records.query", { type: "contact", limit: 100 });
      assert.equal(before.rows.length, 1, "and none of the records can be seen: none was registered as a resource");
    } finally {
      await stop(d);
    }
  },
);
