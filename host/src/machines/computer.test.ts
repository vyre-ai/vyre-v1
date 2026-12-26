// A person's computer says which one it is: the name its owner gave it and an id kept in its data folder. A second sign-in on the same computer says the same id.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseReport } from "./report.ts";
import { createReporter } from "./reporter.ts";

const reporter = (dataDir: string, computer?: { name(): string }) =>
  createReporter({
    dataDir,
    version: "2.0.0",
    runs: () => ({ turns: 0, agentComputers: 0, sites: 0, automations: 0 }),
    engines: () => [],
    docker: () => false,
    ...(computer ? { computer } : {}),
  });

test("the id stays the same for one data folder, differs between two, and a server sends none", () => {
  const a = mkdtempSync(path.join(os.tmpdir(), "pc-")),
    b = mkdtempSync(path.join(os.tmpdir(), "pc-"));
  const said = (dir: string) => parseReport(reporter(dir, { name: () => "Dana's MacBook" }).report())?.computer;
  assert.equal(said(a)?.name, "Dana's MacBook");
  assert.equal(said(a)?.id, said(a)?.id);
  assert.notEqual(said(a)?.id, said(b)?.id);
  assert.equal(reporter(a).report().computer, undefined);
});

test("an id that is not one is not kept", () => {
  const r = reporter(mkdtempSync(path.join(os.tmpdir(), "pc-")), { name: () => "x" }).report();
  assert.equal(parseReport({ ...r, computer: { id: "../../x", name: "x" } })?.computer, undefined);
});
