// What Vyre says about its own license. From 2.0.1 it is the Elastic License 2.0, its text unchanged; other people's notices stay. team/v1/LICENSING.md.
// @reads ../../LICENSE ../../LICENSE-APACHE ../../NOTICE ../../README.md ../../images/vyred/Dockerfile ../../apps/desktop/src-tauri/Cargo.toml ../../scripts/security/deny.toml ../../apps/desktop/src-tauri/deny.toml

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const read = (f: string): string => fs.readFileSync(path.resolve(import.meta.dirname, "../..", f), "utf8");
/** Elastic's own copy (elastic/elasticsearch licenses/ELASTIC-LICENSE-2.0.txt). A changed word changes the terms. */
const ELASTIC_2 = "48255018b41fc0e965b1115af7e6779bc218bb8a6747d561da800d5022622aa2";

test("LICENSE is the Elastic License 2.0, word for word", () => {
  assert.equal(createHash("sha256").update(read("LICENSE")).digest("hex"), ELASTIC_2);
});

test("the notice and the front page say so, and the borrowed code keeps its notice and its license text", () => {
  assert.match(read("NOTICE"), /open to read under the Elastic License 2\.0/);
  assert.match(read("README.md"), /open to read under the \[Elastic License 2\.0\]/);
  assert.doesNotMatch(read("README.md"), /licensed under Apache|open source/i);
  assert.match(read("NOTICE"), /derived from Paseo.*Apache License 2\.0.*LICENSE-APACHE/);
  assert.match(read("LICENSE-APACHE"), /Apache License\s+Version 2\.0, January 2004/);
});

test("our own packages declare the same license", () => {
  assert.match(read("images/vyred/Dockerfile"), /org\.opencontainers\.image\.licenses="Elastic-2\.0"/);
  assert.match(read("apps/desktop/src-tauri/Cargo.toml"), /^license = "Elastic-2\.0"$/m);
});

test("the license check accepts the Elastic License for our own desktop crate and for nothing else", () => {
  // two lists: the security check's, and the desktop build's own
  for (const list of ["scripts/security/deny.toml", "apps/desktop/src-tauri/deny.toml"]) {
    const deny = read(list);
    assert.match(deny, /\[\[licenses\.exceptions\]\]\ncrate = "vyre-desktop"\nallow = \["Elastic-2\.0"\]/, list);
    assert.equal(deny.match(/"Elastic-2\.0"/g)?.length, 1, list);
  }
});
