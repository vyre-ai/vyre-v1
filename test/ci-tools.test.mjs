import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { specifiers, resolve, imports, importsAndNamed, dependents, testsReaching, cacheKey } from "../scripts/lib/graph.mjs";
import { select } from "../scripts/ci-select.mjs";

const files = {
  "lib/a.mjs": "export const a = 1;",
  "lib/a.test.mjs": 'import "./a.mjs";',
  "lib/b.mjs": 'import { a } from "./a.mjs";',
  "lib/c.mjs": "export const c = 1;",
};
const tracked = new Set(Object.keys(files));
const read = (f) => files[f];

test("specifiers finds imports and @reads", () => {
  assert.deepEqual(specifiers('import x from "./x.mjs";\n// @reads fixtures/y.json').sort(), [
    "./x.mjs",
    "fixtures/y.json",
  ]);
});
test("resolve maps relative specifiers", () => assert.equal(resolve("lib/b.mjs", "./a.mjs", tracked), "lib/a.mjs"));
test("tests reaching a file follow the chain", () => {
  const rev = dependents(imports(tracked, read));
  assert.deepEqual(testsReaching("lib/a.mjs", rev), ["lib/a.test.mjs"]);
  assert.deepEqual(testsReaching("lib/b.mjs", rev), []);
});
test("select picks affected tests and flags uncovered code", () => {
  assert.deepEqual(select({ changed: ["lib/a.mjs"], tracked, read }).files, ["lib/a.test.mjs"]);
  assert.deepEqual(select({ changed: ["lib/c.mjs"], tracked, read }).uncovered, ["lib/c.mjs"]);
  assert.equal(select({ changed: ["package.json"], tracked, read }).all, true);
});
test("cache key changes with content", () => {
  const env = { node: "v24", runner: "1", tag: "t" };
  const k1 = cacheKey("lib/a.test.mjs", imports(tracked, read), read, env);
  const k2 = cacheKey("lib/a.test.mjs", imports(tracked, read), (f) => read(f) + (f === "lib/a.mjs" ? " " : ""), env);
  assert.notEqual(k1, k2);
});
test("a cached pass notices a change in a file the test only names, not imports", () => {
  const env = { node: "v24", runner: "1", tag: "t" };
  const tree = {
    "tools/run.test.ts": 'const p = path.join(HERE, "server"); read("../ui/tokens.css"); read("docs/start.md"); read("nothing-here");',
    "tools/server": "#!/bin/sh",
    "ui/tokens.css": "a{}",
    "docs/start.md": "# start",
  };
  const all = new Set(Object.keys(tree));
  const plain = (f) => tree[f];
  const fwd = importsAndNamed(all, plain);
  const before = cacheKey("tools/run.test.ts", fwd, plain, env);
  for (const changed of ["tools/server", "ui/tokens.css", "docs/start.md"])
    assert.notEqual(cacheKey("tools/run.test.ts", fwd, (f) => plain(f) + (f === changed ? " " : ""), env), before, changed);
});
test("a pass is not kept when a test puts the name together, and any file in that folder changed", () => {
  const env = { node: "v1", runner: "1", tag: "t" };
  for (const reads of ["new URL(`../migrations/${f}`, import.meta.url)", 'new URL("../migrations/" + f, import.meta.url)', 'path.join(HERE, "../migrations", f)', "new URL(`../migrations/00${n}_x.sql`, import.meta.url)", 'join(dirname(fileURLToPath(import.meta.url)), "..", "migrations")', "path.join(HERE, '..', 'migrations', f)"]) {
    const tree = { "mod/tests/a.test.ts": `readFileSync(${reads});`, "mod/migrations/0001_x.sql": "select 1", "mod/migrations/old/0002_y.sql": "select 2", "mod/other.sql": "select 3" };
    const plain = (f) => tree[f];
    const fwd = importsAndNamed(new Set(Object.keys(tree)), plain);
    const key = (changed) => cacheKey("mod/tests/a.test.ts", fwd, (f) => plain(f) + (f === changed ? " " : ""), env);
    for (const f of ["mod/migrations/0001_x.sql", "mod/migrations/old/0002_y.sql"]) assert.notEqual(key(f), key(), `${reads}: ${f}`);
    assert.equal(key("mod/other.sql"), key(), `${reads}: a file elsewhere`);
  }
});
test("a pass is not kept when a helper of the test, or the code itself, puts the name together, and any file in that folder changed", () => {
  const env = { node: "v1", runner: "1", tag: "t" };
  for (const helper of ["mod/tests/kit.ts", "mod/fixtures/db.ts", "testkit/db.ts", "test/support/db.ts", "mod/handlers/projections.ts"]) {
    const tree = {
      "mod/tests/a.test.ts": `import { db } from "../../${helper}";`,
      [helper]: `readFileSync(new URL(\`${path.posix.relative(path.posix.dirname(helper), "mod/migrations")}/\${f}\`, import.meta.url));`,
      "mod/migrations/0001_x.sql": "select 1",
      "mod/other.sql": "select 3",
    };
    const plain = (f) => tree[f];
    const fwd = importsAndNamed(new Set(Object.keys(tree)), plain);
    const key = (changed) => cacheKey("mod/tests/a.test.ts", fwd, (f) => plain(f) + (f === changed ? " " : ""), env);
    assert.notEqual(key(helper), key(), `${helper}: the premise, the test uses it`);
    assert.notEqual(key("mod/migrations/0001_x.sql"), key(), helper);
    assert.equal(key("mod/other.sql"), key(), `${helper}: a file elsewhere`);
  }
});
test("a file that one test names still starts every test when it changes, because another may read it unseen", () => {
  const tree = {
    "tools/run.test.mjs": 'const p = path.join(HERE, "server");',
    "tools/other.test.mjs": 'read("tools", "ser" + "ver");',
    "tools/server": "#!/bin/sh",
  };
  const picked = select({ changed: ["tools/server"], tracked: new Set(Object.keys(tree)), read: (f) => tree[f] });
  assert.equal(picked.all, true);
});
