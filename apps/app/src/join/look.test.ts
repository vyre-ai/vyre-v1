// The ways into Vyre wear the 2.0 look: the web app loads its colours before the first paint, and both frames ask for them.
// @reads /apps/app/index.web.tsx
// @reads /apps/app/src/join/kit.tsx
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), "utf8");

test("the opening screen and the ways in wear 2.0 colours from the first paint", () => {
  assert.match(read("../../index.web.tsx"), /^import "\.\.\/\.\.\/ui\/src\/v2\/tokens\.css";$/m);
  assert.equal(read("./kit.tsx").match(/v2old: "1"/g)?.length, 2);
});
