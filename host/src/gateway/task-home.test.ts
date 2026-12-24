import test from "node:test";
import assert from "node:assert/strict";
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import { runHome } from "./task-home.ts";
import type { TaskPlaces } from "./task-home.ts";

type Run = NonNullable<ReturnType<TaskPlaces["runOf"]>>;

const row = (id: string, type: ResourceRow["type"], parent_id: string | null): ResourceRow =>
  ({ id, type, parent_id, owner_id: "usr_ruby", label: 0 }) as ResourceRow;
const placesOf = (runs: Record<string, Run>): TaskPlaces => ({
  recordOf: () => null,
  projectOn: () => null,
  tasksOn: () => [],
  parentOf: () => null,
  agentOf: () => null,
  madeFrom: () => null,
  openAgent: () => true,
  namedOn: () => [],
  childrenOf: () => [],
  runOf: (id) => runs[id] ?? null,
  runsOn: () => [],
  ownerOfChat: () => null,
  chatsOf: () => [],
});
const nightly: Run = { about: { type: "automation", id: "aut_nightly" }, chat: null, parentRun: null };
const started: Run = { about: null, chat: null, parentRun: "run_nightly" };

test("an automation's run lives under the automation, and a run it starts lives under that run", () => {
  // the first run stayed private when its automation was given to the Space, so the two homes are not the same people
  const rows = [row("aut_nightly", "automation", "spc_a"), row("run_nightly", "run", null), row("run_child", "run", "spc_a")];
  const find = (id: string): ResourceRow | undefined => rows.find((r) => r.id === id);
  const places = placesOf({ run_nightly: nightly, run_child: started });
  assert.equal(runHome(places, find, "run_nightly"), "aut_nightly");
  assert.equal(runHome(places, find, "run_child"), "run_nightly");
});

test("a run is never put under a run that hangs under it", () => {
  const rows = [row("aut_nightly", "automation", "spc_a"), row("run_nightly", "run", "run_child"), row("run_child", "run", "spc_a")];
  const find = (id: string): ResourceRow | undefined => rows.find((r) => r.id === id);
  assert.equal(runHome(placesOf({ run_nightly: nightly, run_child: started }), find, "run_child"), "aut_nightly");
});
