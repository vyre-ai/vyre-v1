// The second half of install.round8.backcut.test.ts: the power goes again while the server recovers.
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { everyCut } from "./install.round8.backcut-kit.test.ts";

test("the power goes a second time, at any step while the server recovers from the first: it still starts, on the release before", () => {
  everyCut("recovery", "cmd_start", (dir) => {
    fs.writeFileSync(path.join(dir, "state/update.pending"), "releases/1.0.0\n");
    fs.mkdirSync(path.join(dir, "state/update.lock"));
    fs.writeFileSync(path.join(dir, "state/update.lock/pid"), `${process.pid}\n`);
    fs.writeFileSync(path.join(dir, "state/update.boot"), `${process.pid} the-one-before\n`);
  });
});
