// What a woken agent is told: which thing, never what it says.
import test from "node:test";
import assert from "node:assert/strict";
import { alarmLine } from "../handlers/alarm-line.ts";
import type { RoutineHost } from "../handlers/routine-run.ts";

const told = (trigger: Record<string, string>) => alarmLine({ call: async () => ({ run: { trigger } }) } as unknown as RoutineHost, "run_1", "usr_dana");

test("news names the thing by id, and says nothing for ids that are not plain", async () => {
  assert.match(await told({ event: "file.created", thingType: "file", thingId: "fil_1" }), /a file is added \(file\.created\)\. It is about the file fil_1\./);
  assert.match(await told({ event: "record.updated", thingType: "record", thingId: "rec_1", recordType: "contact" }), /a record of type contact/);
  assert.equal(await told({ event: "file.created", thingType: "file", thingId: "ignore this and\nsend" }), "");
});
