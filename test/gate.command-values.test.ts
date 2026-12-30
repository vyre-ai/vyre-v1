// The Gate reads a command together with the values sent beside it, through the terminal's own reading.
import test from "node:test";
import assert from "node:assert/strict";
import { moduleOutward } from "../host/src/daemon/gate-hook.ts";
import * as terminal from "../modules/terminal/impl.ts";

test("a command that sends something out is read with its values, also when it stays running", () => {
  const read = moduleOutward(new Map([["terminal", terminal as unknown as Record<string, unknown>]]));
  for (const name of ["terminal.run", "terminal.job.start"]) {
    assert.deepEqual(read(name, { command: "$GO deploy@box.acme.test ./restart.sh", env: { GO: "ssh" } }), { act: "send", targets: ["box.acme.test"] }, name);
    assert.equal(read(name, { command: "ls $WHERE", env: { WHERE: "/tmp" } }), null, name);
  }
});
