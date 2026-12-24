import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fromForm, propose } from "../handlers/review.ts";
import { formWrites } from "../handlers/form-writes.ts";
import { formatHlc } from "../../../lib/hlc.ts";
import type { Tx } from "../../../kernel/src/store/projection.ts";

test("every visit of a form is remembered, also after the same form and an agent write the same field again", () => {
  const db = new DatabaseSync(":memory:");
  const tx = {
    exec: (q: string) => db.exec(q),
    run: (q: string, ...a: never[]) => db.prepare(q).run(...a),
    get: (q: string, ...a: never[]) => db.prepare(q).get(...a),
    all: (q: string, ...a: never[]) => db.prepare(q).all(...a),
  } as unknown as Tx;
  db.exec('CREATE TABLE "rt_lead__fm" (id TEXT, field TEXT, hlc TEXT, actor TEXT, PRIMARY KEY (id, field))');
  const visit = (at: number) => {
    db.prepare('INSERT OR REPLACE INTO "rt_lead__fm" VALUES (?, ?, ?, ?)').run("rec_1", "phone", formatHlc({ ms: at, counter: 0, deviceId: "d" }), "svc_forms");
    fromForm(tx, { type: "lead", recordId: "rec_1" });
  };
  for (const at of [100_000, 200_000, 300_000]) visit(at);
  propose(tx, { type: "lead", recordId: "rec_1", field: "phone", source: { kind: "agent", actor: "agt_1", at: 400_000 } });
  const byForm = formWrites(tx, "lead", "rec_1");
  for (const at of [100_000, 200_000, 300_000]) assert.equal(byForm("svc_forms", at), true, `the visit at ${at}`);
  assert.equal(byForm("svc_forms", 400_000), false, "no form wrote then");
  assert.equal(byForm("per_dana", 200_000), false, "a person's change stays theirs");
});
